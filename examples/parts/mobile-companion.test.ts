import dgram from "node:dgram";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PartDefinition } from "../../core/contracts.ts";
import { createKernel } from "../../core/kernel.ts";
import { blueprintBoardPart } from "../../parts/blueprint-board/index.ts";
import { remoteCommanderPart } from "../../parts/remote-commander/index.ts";
import { createDialogueRouteHandler } from "../../parts/session-orchestrator/dialogue-route.ts";
import mobileCompanionRaw, {
  buildMdnsBrowsePacket,
  classifyEndpointSlot,
  createCompanionStore,
  isFakeIp19818,
  isVirtualNicName,
  parseArpNeighbors,
  parseMdnsServiceRecords,
} from "./mobile-companion.mjs";

const mobileCompanionPart: PartDefinition = {
  id: mobileCompanionRaw.id,
  name: mobileCompanionRaw.name,
  summary: mobileCompanionRaw.summary,
  requires: [],
  provides: [],
  standalone: true,
  async mount(chassis, env) {
    await mobileCompanionRaw.mount(chassis, env);
  },
};

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix = "wb-mobile-companion-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000, stepMs = 25): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

interface MockPhoneServer {
  host: string;
  port: number;
  pairedCalls: Array<Record<string, unknown>>;
  execCalls: Array<Record<string, unknown>>;
  inboxItems: Array<Record<string, unknown>>;
  setOutbox: (items: Array<{ reqId: string; payload: Record<string, unknown> }>) => void;
  setExecHandler: (fn: (body: Record<string, unknown>) => Record<string, unknown>) => void;
  setPairingCode: (code: string) => void;
  close: () => Promise<void>;
}

async function startMockPhoneCompanion(
  expectedToken: string,
  opts: { pairingCode?: string; paired?: boolean; manifest?: Record<string, unknown> } = {},
): Promise<MockPhoneServer> {
  let requiredPairingCode = opts.pairingCode ?? "";
  let isPaired = opts.paired ?? false;
  let outboxQueue: Array<{ reqId: string; payload: Record<string, unknown> }> = [];
  const pairedCalls: Array<Record<string, unknown>> = [];
  const execCalls: Array<Record<string, unknown>> = [];
  const inboxItems: Array<Record<string, unknown>> = [];
  let execHandler = (body: Record<string, unknown>): Record<string, unknown> => ({
    ok: true,
    actionId: body.actionId,
    guardState: "normal",
    echoOp: body.op,
  });

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const auth = String(req.headers.authorization || "");

    const send = (status: number, data: unknown) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && url.pathname === "/companion/ping") {
      send(200, {
        ok: true,
        service: "shellmind-mobile",
        contractVersion: 2,
        deviceId: "mock-phone-01",
        deviceName: "ShellMind Test Phone",
        capabilities: ["bg_open", "bg_snapshot", "bg_act_batch"],
        virtualDisplayReady: true,
        paired: isPaired,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/companion/manifest") {
      if (!opts.manifest) {
        send(404, { ok: false, error: "Not found" });
        return;
      }
      send(200, { ok: true, manifest: opts.manifest });
      return;
    }

    if (req.method === "POST" && url.pathname === "/companion/pair") {
      pairedCalls.push(body);
      if (requiredPairingCode && String(body.pairingCode || "") !== requiredPairingCode) {
        send(403, { ok: false, error: "配对码错误" });
        return;
      }
      isPaired = true;
      send(200, { ok: true, paired: true });
      return;
    }

    if (auth !== `Bearer ${expectedToken}`) {
      send(401, { ok: false, error: "Unauthorized" });
      return;
    }

    if (req.method === "POST" && url.pathname === "/companion/exec") {
      execCalls.push(body);
      send(200, execHandler(body));
      return;
    }

    if (req.method === "GET" && url.pathname === "/companion/outbox") {
      const batch = outboxQueue.splice(0, outboxQueue.length);
      send(200, { ok: true, requests: batch });
      return;
    }

    if (req.method === "POST" && url.pathname === "/companion/inbox") {
      inboxItems.push(body);
      send(200, { ok: true });
      return;
    }

    send(404, { ok: false, error: "Not found" });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as { port: number };
  const close = async () => {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  };
  cleanups.push(close);

  return {
    host: `127.0.0.1:${addr.port}`,
    port: addr.port,
    pairedCalls,
    execCalls,
    inboxItems,
    setOutbox(items) { outboxQueue = [...items]; },
    setExecHandler(fn) { execHandler = fn; },
    setPairingCode(code) { requiredPairingCode = code; },
    close,
  };
}

async function reserveFreePort(): Promise<number> {
  const srv = http.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  const port = (srv.address() as { port: number }).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await Promise.resolve(fn()).catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    for (let i = 0; i < 4; i += 1) {
      try {
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 30));
      }
    }
  }
});

describe("mobile-companion · zero-firewall outbound (:8953) & reverse relay", () => {
  it("pairs via POST /remote/mobile/pair, persists companionHost, and updates online + outbound state", async () => {
    const ws = makeTemp();
    const homeDir = makeTemp();
    const token = "tok_test_pair_123456";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const phone = await startMockPhoneCompanion(token, { pairingCode: "8848" });
    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => kernel.dispose());

    const contrib = kernel.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib?.() as { lanPort: number }).lanPort;
    expect(lanPort).toBeGreaterThan(0);

    // Wrong pairing code returns 403 JSON error with Chinese explanation
    const badRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: phone.host, pairingCode: "0000" }),
    });
    expect(badRes.status).toBe(403);
    const badJson = (await badRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toContain("配对码");

    // Correct pairing code succeeds and persists companionHost
    const pairRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: phone.host, pairingCode: "8848" }),
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as {
      ok: boolean;
      device: { online: boolean; deviceId: string; transport: string; paired: boolean };
      outbound: { active: boolean; companionUrl: string; paired: boolean; virtualDisplayReady: boolean };
    };
    expect(pairJson.ok).toBe(true);
    expect(pairJson.device.online).toBe(true);
    expect(pairJson.device.deviceId).toBe("mock-phone-01");
    expect(pairJson.device.transport).toBe("outbound-8953");
    expect(pairJson.outbound).toMatchObject({
      active: true,
      companionUrl: `http://${phone.host}`,
      paired: true,
      virtualDisplayReady: true,
    });

    const remoteDisk = JSON.parse(readFileSync(join(homeDir, "remote-commander.json"), "utf8")) as Record<string, unknown>;
    expect(remoteDisk.companionHost).toBeUndefined();
    expect(remoteDisk.token).toBe(token);
    expect(existsSync(join(homeDir, "mobile-companion.json"))).toBe(true);
    const ledger = JSON.parse(readFileSync(join(homeDir, "mobile-companion.json"), "utf8")) as {
      version: number;
      activeDeviceId: string;
      devices: Record<string, { deviceId: string; deviceName: string; paired: boolean; endpoints: { usb: string; lan: string[]; hotspot: string; tailscale: string } }>;
    };
    expect(ledger.version).toBe(1);
    expect(ledger.activeDeviceId).toBe("mock-phone-01");
    expect(ledger.devices["mock-phone-01"]).toMatchObject({
      deviceId: "mock-phone-01",
      deviceName: "ShellMind Test Phone",
      paired: true,
    });
    expect(ledger.devices["mock-phone-01"].endpoints.usb).toBe(phone.host);

    const state = contrib?.() as { mobileDevice: { online: boolean }; outbound: { active: boolean }; companionLinkState: { status: string; transport: string } };
    expect(state.mobileDevice.online).toBe(true);
    expect(state.outbound.active).toBe(true);
    expect(state.companionLinkState).toMatchObject({ status: "connected", transport: "usb" });

    // Stage 1 discover finds known paired phone automatically without 403
    phone.setPairingCode("");
    const discRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/discover`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as { ok: boolean; found: string; stage: string; autoConnected: boolean };
    expect(discJson).toMatchObject({ ok: true, found: phone.host, stage: "known", autoConnected: true });
  });

  it("executes wb_mobile directly via POST /companion/exec and converts screenshotJpegB64 to images", async () => {
    const ws = makeTemp();
    const homeDir = makeTemp();
    const token = "tok_test_exec_123456";
    const phone = await startMockPhoneCompanion(token, { paired: true });
    phone.setExecHandler((body) => ({
      ok: true,
      actionId: body.actionId,
      guardState: "payment_blocked",
      note: "direct-8953-ok",
      screenshotJpegB64: "R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=",
    }));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => kernel.dispose());

    const out = (await kernel.handleTool(
      "wb_mobile",
      {
        op: "bg_snapshot",
        packageName: "com.example.shop",
        ticketId: "T-007",
        timeoutMs: 3000,
      },
      { role: "worker", actor: "worker.errand" },
    )) as Record<string, unknown>;

    expect(phone.execCalls).toHaveLength(1);
    expect(phone.execCalls[0]).toMatchObject({
      ticketId: "T-007",
      op: "bg_snapshot",
      params: { packageName: "com.example.shop" },
    });
    expect(out).toMatchObject({
      ok: true,
      op: "bg_snapshot",
      guardState: "payment_blocked",
      transport: "outbound-8953",
      note: "direct-8953-ok",
      images: [{ mimeType: "image/jpeg", base64: "R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=" }],
    });

    // When :8953 goes offline and no :8952 poller is active, wb_mobile throws descriptive error
    await phone.close();
    await expect(
      kernel.handleTool("wb_mobile", { op: "bg_snapshot", timeoutMs: 1000 }, { role: "coordinator" }),
    ).rejects.toThrow(/直连执行 bg_snapshot 失败/);
  });

  it("relays phone outbox remote commands and @coordinator /dialogue messages back to phone inbox", async () => {
    const ws = makeTemp();
    const homeDir = makeTemp();
    const token = "tok_test_relay_123456";
    const phone = await startMockPhoneCompanion(token, { paired: true });

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true },
    });
    cleanups.push(() => kernel.dispose());

    const chassis = kernel.getChassis();
    const syncEvents: Array<Record<string, unknown>> = [];
    chassis.on("agent.sync", (ev) => syncEvents.push(ev as Record<string, unknown>));
    chassis.registerRoute?.(
      "/dialogue",
      createDialogueRouteHandler({ timeline: chassis.timeline, emit: chassis.emit }),
    );

    phone.setOutbox([
      {
        reqId: "req-cmd-1",
        payload: { text: "进度", senderId: "owner-phone" },
      },
      {
        reqId: "req-dlg-1",
        payload: { target: "@coordinator", message: "请先跑单测再打包", actor: "human:phone" },
      },
      {
        reqId: "req-route-1",
        payload: { path: "/remote/state", method: "GET" },
      },
      {
        reqId: "req-cmd-1", // duplicate reqId must be deduplicated
        payload: { text: "帮助", senderId: "owner-phone" },
      },
    ]);

    await waitFor(() => phone.inboxItems.length >= 3, 5000);

    expect(phone.inboxItems).toHaveLength(3);
    const cmdReply = phone.inboxItems.find((i) => i.reqId === "req-cmd-1")!;
    expect(cmdReply).toMatchObject({
      reqId: "req-cmd-1",
      ok: true,
      status: 200,
    });
    expect(typeof cmdReply.reply).toBe("string");
    expect((cmdReply.reply as string).length).toBeGreaterThan(0);

    const dlgReply = phone.inboxItems.find((i) => i.reqId === "req-dlg-1")!;
    expect(dlgReply).toMatchObject({
      reqId: "req-dlg-1",
      ok: true,
      status: 200,
      tier: "dialogue",
      data: { ok: true, target: "@coordinator", queued: true },
    });
    expect(syncEvents.some((e) => e.to === "@coordinator" && e.message === "请先跑单测再打包")).toBe(true);

    const routeReply = phone.inboxItems.find((i) => i.reqId === "req-route-1")!;
    expect(routeReply).toMatchObject({
      reqId: "req-route-1",
      ok: true,
      status: 200,
      tier: "route",
    });

    const contrib = chassis.getStateContributions?.().mobileCompanion?.() as {
      outbound: { active: boolean; relayedCount: number };
    };
    expect(contrib.outbound.active).toBe(true);
    expect(contrib.outbound.relayedCount).toBe(3);
  });

  it("falls back to :8952 poll/result queue when :8953 fails and a :8952 poller is active", async () => {
    const ws = makeTemp();
    const homeDir = makeTemp();
    const token = "tok_test_fallback_123";
    const phone = await startMockPhoneCompanion(token, { paired: true });

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => kernel.dispose());

    const contrib = kernel.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib?.() as { lanPort: number }).lanPort;

    // Close :8953 phone server, then register an active :8952 long-poll waiter
    await phone.close();
    const pollPromise = fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/poll`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: "fallback-8952", waitMs: 3000 }),
    });
    await waitFor(() => (contrib?.() as { companionLinkState?: { status?: string; transport?: string } })?.companionLinkState?.transport === "relay", 2000);

    const toolPromise = kernel.handleTool(
      "wb_mobile",
      { op: "bg_open", packageName: "com.example.fallback", timeoutMs: 3000 },
      { role: "worker" },
    );

    const pollRes = await pollPromise;
    expect(pollRes.status).toBe(200);
    const pollJson = (await pollRes.json()) as { action?: { actionId: string; op: string } };
    expect(pollJson.action?.op).toBe("bg_open");

    const resPost = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/result`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ actionId: pollJson.action!.actionId, ok: true, note: "8952-fallback" }),
    });
    expect(resPost.status).toBe(200);
    expect(await toolPromise).toMatchObject({ ok: true, op: "bg_open", note: "8952-fallback" });
  });

  it("hands off LOCK_KEY cleanly across sequential kernel mounts on the same port without EADDRINUSE", async () => {
    const ws = makeTemp();
    const homeDir = makeTemp();
    const token = "tok_test_hot_reload";
    const port = await reserveFreePort();
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: port }),
      "utf8",
    );

    const k1 = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: port, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => k1.dispose());

    const s1 = k1.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      lanError?: string;
    };
    expect(s1.lanListening).toBe(true);
    expect(s1.lanPort).toBe(port);
    expect(s1.lanError).toBeUndefined();

    // Mount second instance on the exact same port BEFORE k1.dispose() — LOCK_KEY must yield cleanly
    const k2 = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: port, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => k2.dispose());

    const s2 = k2.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      lanError?: string;
    };
    expect(s2.lanListening).toBe(true);
    expect(s2.lanPort).toBe(port);
    expect(s2.lanError).toBeUndefined();

    const pingRes = await fetch(`http://127.0.0.1:${port}/api/workbench-v2/remote/ping`);
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toMatchObject({ ok: true, lanPort: port, lanListening: true });

    await k1.dispose();
    // k1 disposal must NOT tear down k2's active server
    const pingAfterK1Dispose = await fetch(`http://127.0.0.1:${port}/api/workbench-v2/remote/ping`);
    expect(pingAfterK1Dispose.status).toBe(200);
  });

  it("serves dual-workspace multi-tenant Hub without EADDRINUSE and routes by ?workspaceDir= or hostAttached", async () => {
    const ws1 = makeTemp("wb-hub-ws1-");
    const ws2 = makeTemp("wb-hub-ws2-");
    const homeDir = makeTemp("wb-hub-home-");
    const token = "tok_test_multi_ws_123";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );
    mkdirSync(join(ws2, ".workbench"), { recursive: true });
    writeFileSync(join(ws2, ".workbench", "sessions.json"), JSON.stringify({ hostSessionId: "coord-ws2", hostAttached: true }), "utf8");

    const [k1, k2] = await Promise.all([
      createKernel({
        workspaceDir: ws1,
        homeDir,
        parts: [remoteCommanderPart, mobileCompanionPart],
        config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
      }),
      createKernel({
        workspaceDir: ws2,
        homeDir,
        parts: [remoteCommanderPart, mobileCompanionPart],
        config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
      }),
    ]);
    cleanups.push(() => k2.dispose());
    cleanups.push(() => k1.dispose());

    const s1 = k1.getChassis().getStateContributions?.().mobileCompanion?.() as { lanListening: boolean; lanPort: number; lanError?: string; workspaceCount: number };
    const s2 = k2.getChassis().getStateContributions?.().mobileCompanion?.() as { lanListening: boolean; lanPort: number; lanError?: string; workspaceCount: number };
    expect(s1.lanListening).toBe(true);
    expect(s2.lanListening).toBe(true);
    expect(s1.lanError).toBeUndefined();
    expect(s2.lanError).toBeUndefined();
    expect(s1.lanPort).toBe(s2.lanPort);
    expect(s2.workspaceCount).toBe(2);

    const pingRes = await fetch(`http://127.0.0.1:${s1.lanPort}/api/workbench-v2/remote/ping`);
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toMatchObject({ ok: true, lanListening: true, workspaceCount: 2 });

    // Default routing selects hostAttached workspace (ws2)
    k1.getChassis().timeline.append({ kind: "system", topic: "t1", actor: "a", summary: "ws1-only" });
    const defaultStateRes = await fetch(`http://127.0.0.1:${s1.lanPort}/api/workbench-v2/remote/state?sinceSeq=0`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const defaultJson = (await defaultStateRes.json()) as { events: Array<{ summary: string }> };
    expect(defaultJson.events.some((e) => e.summary === "ws1-only")).toBe(false);

    // Explicit ?workspaceDir= routes directly to ws1
    const ws1StateRes = await fetch(
      `http://127.0.0.1:${s1.lanPort}/api/workbench-v2/remote/state?sinceSeq=0&workspaceDir=${encodeURIComponent(ws1)}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    const ws1Json = (await ws1StateRes.json()) as { events: Array<{ summary: string }> };
    expect(ws1Json.events.some((e) => e.summary === "ws1-only")).toBe(true);

    // Disposing ws1 keeps ws2's hub server alive; disposing ws2 tears it down
    await k1.dispose();
    const pingAfterWs1 = await fetch(`http://127.0.0.1:${s1.lanPort}/api/workbench-v2/remote/ping`);
    expect(pingAfterWs1.status).toBe(200);
    expect(await pingAfterWs1.json()).toMatchObject({ ok: true, lanListening: true, workspaceCount: 1 });
  });

  it("allows qa role to call wb_mobile with registerPreview + outbound beams, and handles POST /remote/mobile/artifact", async () => {
    const ws = makeTemp("wb-mob-qa-");
    const homeDir = makeTemp("wb-mob-qa-home-");
    const token = "tok_test_qa_artifact_123";
    const phone = await startMockPhoneCompanion(token, { paired: true });
    const sampleB64 = "R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=";
    phone.setExecHandler((body) => ({
      ok: true,
      actionId: body.actionId,
      guardState: "normal",
      note: "qa-live-shot",
      screenshotJpegB64: sampleB64,
    }));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [blueprintBoardPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => kernel.dispose());

    const chassis = kernel.getChassis();
    const mobileEvents: Array<Record<string, unknown>> = [];
    const previewEvents: Array<Record<string, unknown>> = [];
    const syncEvents: Array<Record<string, unknown>> = [];
    chassis.on("mobile.updated", (p) => mobileEvents.push(p as Record<string, unknown>));
    chassis.on("preview.updated", (p) => previewEvents.push(p as Record<string, unknown>));
    chassis.on("agent.sync", (p) => syncEvents.push(p as Record<string, unknown>));

    const out = (await kernel.handleTool(
      "wb_mobile",
      {
        op: "bg_snapshot",
        ticketId: "T-0099",
        registerPreview: true,
        previewLabel: "真机 QA 截图",
        timeoutMs: 3000,
      },
      { role: "qa", actor: "qa.blackbox" },
    )) as {
      ok: boolean;
      preview?: { versionId: string; entryFile: string; imageFile: string; previewRegistered: boolean };
    };

    expect(out.ok).toBe(true);
    expect(out.preview?.previewRegistered).toBe(true);
    expect(existsSync(join(ws, out.preview!.imageFile))).toBe(true);
    expect(existsSync(join(ws, out.preview!.entryFile))).toBe(true);
    expect(mobileEvents.some((e) => e.direction === "outbound" && e.actorRole === "qa" && e.op === "bg_snapshot" && e.ticketId === "T-0099")).toBe(true);
    expect(previewEvents.some((e) => e.versionId === out.preview!.versionId)).toBe(true);

    // POST /remote/mobile/artifact saves JPEG + HTML, registers preview, and wakes @T-0100
    const s = chassis.getStateContributions?.().mobileCompanion?.() as { lanPort: number };
    const artRes = await fetch(`http://127.0.0.1:${s.lanPort}/api/workbench-v2/remote/mobile/artifact`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        imageJpegB64: `data:image/jpeg;base64,${sampleB64}`,
        label: "扫码实拍",
        ticketId: "T-0100",
        note: "已完成真机扫码",
      }),
    });
    expect(artRes.status).toBe(200);
    const artJson = (await artRes.json()) as {
      ok: boolean;
      versionId: string;
      entryFile: string;
      imageFile: string;
      previewRegistered: boolean;
    };
    expect(artJson.ok).toBe(true);
    expect(artJson.previewRegistered).toBe(true);
    expect(existsSync(join(ws, artJson.imageFile))).toBe(true);
    expect(existsSync(join(ws, artJson.entryFile))).toBe(true);
    expect(syncEvents.some((e) => e.to === "@T-0100" && e.ticketId === "T-0100" && e.topic === "mobile.artifact")).toBe(true);
    expect(chassis.timeline.readAll().some((ev) => ev.kind === "sync" && ev.to === "@T-0100" && ev.topic === "mobile.artifact")).toBe(true);
  });

  it("auto-falls back on EADDRINUSE with lanFallbackFrom and reports lanPort: 0 honestly when strictLanPort is true", async () => {
    const ws = makeTemp("wb-mob-fallback-");
    const homeDir = makeTemp("wb-mob-fallback-home-");
    const token = "tok_test_eaddrinuse_123";

    const blocker = http.createServer((_req, res) => { res.statusCode = 200; res.end("busy"); });
    await new Promise<void>((resolve) => blocker.listen(0, "0.0.0.0", () => resolve()));
    const busyPort = (blocker.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((resolve) => {
      blocker.closeAllConnections?.();
      blocker.close(() => resolve());
    }));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: busyPort }),
      "utf8",
    );

    const k1 = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: busyPort, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => k1.dispose());

    const s1 = k1.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      requestedLanPort: number;
      lanFallbackFrom?: number;
      candidateUrls: string[];
    };
    expect(s1.lanListening).toBe(true);
    expect(s1.lanPort).toBeGreaterThan(0);
    expect(s1.lanPort).not.toBe(busyPort);
    expect(s1.requestedLanPort).toBe(busyPort);
    expect(s1.lanFallbackFrom).toBe(busyPort);
    for (const url of s1.candidateUrls) {
      expect(url).toContain(`:${s1.lanPort}/api/workbench-v2/remote`);
      expect(url).not.toContain(`:${busyPort}/`);
    }

    const pingRes = await fetch(`http://127.0.0.1:${s1.lanPort}/api/workbench-v2/remote/ping`);
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toMatchObject({ ok: true, lanPort: s1.lanPort, lanListening: true });

    await k1.dispose();

    const k2 = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: {
        lanPort: busyPort,
        strictLanPort: true,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
      },
    });
    cleanups.push(() => k2.dispose());

    const s2 = k2.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      requestedLanPort: number;
      lanFallbackFrom?: number;
      lanError?: string;
      candidateUrls: string[];
    };
    expect(s2.lanListening).toBe(false);
    expect(s2.lanPort).toBe(0);
    expect(s2.requestedLanPort).toBe(busyPort);
    expect(s2.lanFallbackFrom).toBeUndefined();
    expect(s2.lanError).toContain("已被占用");
    expect(s2.candidateUrls).toEqual([]);
  });

  it("responds to UDP DSH_EXOSKELETON_FIND_HUB and discover_hub with dynamic lanPort and urls", async () => {
    const ws = makeTemp("wb-mob-udp-");
    const homeDir = makeTemp("wb-mob-udp-home-");
    const token = "tok_test_udp_responder";

    const probeSock = dgram.createSocket("udp4");
    await new Promise<void>((resolve) => probeSock.bind(0, "127.0.0.1", () => resolve()));
    const udpPort = probeSock.address().port;
    await new Promise<void>((resolve) => probeSock.close(() => resolve()));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: 0, discoverUdpPort: udpPort, disableLanDiscovery: true, disableOutboundLoop: true },
    });
    cleanups.push(() => kernel.dispose());

    const state = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      candidateUrls: string[];
    };
    expect(state.lanListening).toBe(true);
    expect(state.lanPort).toBeGreaterThan(0);

    const client = dgram.createSocket("udp4");
    cleanups.push(() => new Promise<void>((resolve) => {
      try { client.close(() => resolve()); } catch { resolve(); }
    }));
    await new Promise<void>((resolve) => client.bind(0, "127.0.0.1", () => resolve()));

    const queryUdp = (payload: string) => new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off("message", onMsg);
        reject(new Error(`UDP responder timed out for ${payload}`));
      }, 2000);
      const onMsg = (msg: Buffer) => {
        clearTimeout(timer);
        client.off("message", onMsg);
        resolve(JSON.parse(msg.toString("utf8")) as Record<string, unknown>);
      };
      client.on("message", onMsg);
      client.send(Buffer.from(payload, "utf8"), udpPort, "127.0.0.1");
    });

    const r1 = await queryUdp("DSH_EXOSKELETON_FIND_HUB");
    expect(r1).toMatchObject({
      ok: true,
      service: "dsh-exoskeleton",
      role: "desktop-hub",
      contractVersion: 2,
      lanPort: state.lanPort,
      urls: state.candidateUrls,
    });

    const r2 = await queryUdp(JSON.stringify({ op: "discover_hub" }));
    expect(r2).toMatchObject({
      ok: true,
      service: "dsh-exoskeleton",
      role: "desktop-hub",
      contractVersion: 2,
      lanPort: state.lanPort,
      urls: state.candidateUrls,
    });
  });

  it("lists unpaired phones on POST /remote/mobile/discover without brute-forcing /companion/pair (zero 403) and surfaces pairError only when explicit wrong pairingCode is given", async () => {
    const ws = makeTemp("wb-mob-disc-");
    const homeDir = makeTemp("wb-mob-disc-home-");
    const token = "tok_test_discover_err";
    const phone = await startMockPhoneCompanion(token, { pairingCode: "9527", paired: false });

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const state = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as { lanPort: number };
    const discRes = await fetch(`http://127.0.0.1:${state.lanPort}/api/workbench-v2/remote/mobile/discover`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as {
      ok: boolean;
      found: string;
      phoneHost: string;
      stage: string;
      pairError?: string;
      autoConnected: boolean;
      message: string;
      devices: Array<{ host: string; name: string; paired: boolean; requiresApproval: boolean }>;
      candidates: string[];
    };
    expect(phone.pairedCalls).toHaveLength(0); // Never brute-force /companion/pair without code!
    expect(discJson).toMatchObject({
      ok: true,
      found: phone.host,
      phoneHost: phone.host,
      stage: "known",
      autoConnected: false,
      candidates: [phone.host],
      devices: [{ host: phone.host, name: "ShellMind Test Phone", paired: false, requiresApproval: true }],
    });
    expect(discJson.pairError).toBeUndefined();
    expect(discJson.message).toContain("请求连接");

    // Explicit wrong pairingCode still surfaces clear pairError
    const discWithBadCode = await fetch(`http://127.0.0.1:${state.lanPort}/api/workbench-v2/remote/mobile/discover`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ pairingCode: "0000" }),
    });
    expect(discWithBadCode.status).toBe(200);
    const badJson = (await discWithBadCode.json()) as { pairError?: string };
    expect(badJson.pairError).toContain("配对码");
  });

  it("ingests /companion/manifest into device.manifest & companionSummary, and passes includeScreenshot: true when registerPreview: true", async () => {
    const ws = makeTemp("wb-mob-manifest-");
    const homeDir = makeTemp("wb-mob-manifest-home-");
    const token = "tok_test_manifest_123";
    const sampleB64 = "R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=";
    const phone = await startMockPhoneCompanion(token, {
      paired: true,
      manifest: {
        name: "Pocket Droid Companion",
        contractVersion: 2,
        port: 8953,
        mcpPath: "/companion/mcp",
        skillPath: "/companion/skill.md",
        summary: "Android virtual-display automation",
        savedRecipes: ["price_compare", { id: "r2", name: "cart_check" }],
        recentApps: ["com.example.shop"],
        ops: ["bg_open", "bg_search", "bg_snapshot"],
      },
    });
    phone.setExecHandler((body) => ({
      ok: true,
      actionId: body.actionId,
      guardState: "normal",
      screenshotJpegB64: sampleB64,
    }));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [blueprintBoardPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const contrib = kernel.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib?.() as { lanPort: number }).lanPort;

    const pairRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: phone.host }),
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as {
      device: { manifest?: { name: string; mcpPath: string; skillPath: string; savedRecipes: unknown[]; recentApps: unknown[]; ops: string[] } };
    };
    expect(pairJson.device.manifest).toMatchObject({
      name: "Pocket Droid Companion",
      mcpPath: "/companion/mcp",
      skillPath: "/companion/skill.md",
      summary: "Android virtual-display automation",
      savedRecipes: ["price_compare", { id: "r2", name: "cart_check" }],
      recentApps: ["com.example.shop"],
      ops: ["bg_open", "bg_search", "bg_snapshot"],
    });

    const stateAfterPair = contrib?.() as { companionSummary: string; mobileDevice: { manifest?: { name: string } } };
    expect(stateAfterPair.mobileDevice.manifest?.name).toBe("Pocket Droid Companion");
    expect(stateAfterPair.companionSummary).toContain("Pocket Droid Companion");
    expect(stateAfterPair.companionSummary).toContain("在线");
    expect(stateAfterPair.companionSummary).toContain("Android virtual-display automation");
    expect(stateAfterPair.companionSummary).toContain("price_compare");
    expect(stateAfterPair.companionSummary).toContain("com.example.shop");
    expect(stateAfterPair.companionSummary).toContain("bg_search");
    expect(stateAfterPair.companionSummary).toContain("worker.errand");

    await kernel.handleTool(
      "wb_mobile",
      {
        op: "bg_snapshot",
        registerPreview: true,
        previewLabel: "自动截图透传",
        timeoutMs: 3000,
      },
      { role: "qa", actor: "qa.blackbox" },
    );
    expect(phone.execCalls).toHaveLength(1);
    expect(phone.execCalls[0]).toMatchObject({
      op: "bg_snapshot",
      includeScreenshot: true,
      params: { includeScreenshot: true },
    });
  });

  it("responds to RFC 6762/6763 mDNS _dsh-exoskeleton._tcp.local. queries with SRV port and TXT records", async () => {
    const ws = makeTemp("wb-mob-mdns-");
    const homeDir = makeTemp("wb-mob-mdns-home-");
    const token = "tok_test_mdns_123";

    const probeSock = dgram.createSocket("udp4");
    await new Promise<void>((resolve) => probeSock.bind(0, "127.0.0.1", () => resolve()));
    const mdnsPort = probeSock.address().port;
    await new Promise<void>((resolve) => probeSock.close(() => resolve()));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: {
        lanPort: 0,
        mdnsPort,
        enableMdnsInTest: true,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
      },
    });
    cleanups.push(() => kernel.dispose());

    const state = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as { lanListening: boolean; lanPort: number };
    expect(state.lanListening).toBe(true);
    expect(state.lanPort).toBeGreaterThan(0);

    const encodeQName = (fqdn: string) => {
      const chunks: Buffer[] = [];
      for (const label of fqdn.replace(/\.+$/, "").split(".")) {
        const b = Buffer.from(label, "utf8");
        chunks.push(Buffer.from([b.length]), b);
      }
      chunks.push(Buffer.from([0]));
      return Buffer.concat(chunks);
    };

    const readName = (buf: Buffer, start: number): { name: string; next: number } => {
      const labels: string[] = [];
      let off = start;
      let end = -1;
      let jumps = 0;
      while (off < buf.length) {
        const len = buf[off];
        if (len === 0) {
          if (end === -1) end = off + 1;
          return { name: labels.join(".") + ".", next: end };
        }
        if ((len & 0xc0) === 0xc0) {
          if (end === -1) end = off + 2;
          jumps += 1;
          expect(jumps).toBeLessThanOrEqual(16);
          off = ((len & 0x3f) << 8) | buf[off + 1];
          continue;
        }
        off += 1;
        labels.push(buf.subarray(off, off + len).toString("utf8"));
        off += len;
      }
      throw new Error("unterminated DNS name");
    };

    const client = dgram.createSocket("udp4");
    cleanups.push(() => new Promise<void>((resolve) => {
      try { client.close(() => resolve()); } catch { resolve(); }
    }));
    await new Promise<void>((resolve) => client.bind(0, "127.0.0.1", () => resolve()));

    // Build PTR query for _dsh-exoskeleton._tcp.local.
    const hdr = Buffer.alloc(12);
    hdr.writeUInt16BE(0x1234, 0);
    hdr.writeUInt16BE(0x0000, 2); // QR=0 standard query
    hdr.writeUInt16BE(1, 4); // qdcount=1
    const qTail = Buffer.alloc(4);
    qTail.writeUInt16BE(12, 0); // PTR
    qTail.writeUInt16BE(1, 2); // IN
    const queryPkt = Buffer.concat([hdr, encodeQName("_dsh-exoskeleton._tcp.local."), qTail]);

    const respPkt = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off("message", onMsg);
        reject(new Error("mDNS query timed out"));
      }, 2000);
      const onMsg = (msg: Buffer) => {
        clearTimeout(timer);
        client.off("message", onMsg);
        resolve(msg);
      };
      client.on("message", onMsg);
      client.send(queryPkt, mdnsPort, "127.0.0.1");
    });

    expect(respPkt.readUInt16BE(0)).toBe(0x1234);
    expect(respPkt.readUInt16BE(2) & 0x8400).toBe(0x8400); // QR=1, AA=1
    const ancount = respPkt.readUInt16BE(6);
    const arcount = respPkt.readUInt16BE(10);
    expect(ancount).toBeGreaterThanOrEqual(1);
    expect(arcount).toBeGreaterThanOrEqual(2);

    let offset = 12;
    const qdcount = respPkt.readUInt16BE(4);
    for (let i = 0; i < qdcount; i += 1) {
      offset = readName(respPkt, offset).next + 4;
    }

    const records: Array<{ name: string; type: number; rdata: Buffer }> = [];
    for (let i = 0; i < ancount + arcount; i += 1) {
      const nm = readName(respPkt, offset);
      offset = nm.next;
      const type = respPkt.readUInt16BE(offset);
      const rdlen = respPkt.readUInt16BE(offset + 8);
      offset += 10;
      records.push({ name: nm.name, type, rdata: respPkt.subarray(offset, offset + rdlen) });
      offset += rdlen;
    }

    const ptrRec = records.find((r) => r.type === 12 && r.name === "_dsh-exoskeleton._tcp.local.");
    expect(ptrRec).toBeDefined();
    const srvRec = records.find((r) => r.type === 33);
    expect(srvRec).toBeDefined();
    expect(srvRec!.rdata.readUInt16BE(4)).toBe(state.lanPort);

    const txtRec = records.find((r) => r.type === 16);
    expect(txtRec).toBeDefined();
    const txtStrings: string[] = [];
    let tOff = 0;
    while (tOff < txtRec!.rdata.length) {
      const l = txtRec!.rdata[tOff];
      tOff += 1;
      txtStrings.push(txtRec!.rdata.subarray(tOff, tOff + l).toString("utf8"));
      tOff += l;
    }
    expect(txtStrings).toEqual([
      "v=2",
      "service=dsh-exoskeleton",
      "path=/api/workbench-v2/remote",
      "mcp=/api/workbench-v2/remote/mcp",
      "skill=/api/workbench-v2/remote/skill.md",
    ]);
  });

  it("pushes remote.reply events to /companion/reply with retry, exposes /remote/replies on :8952, and accepts audioWavB64 artifacts", async () => {
    const workspaceDir = makeTemp("wb-mc-reply-ws-");
    const homeDir = makeTemp("wb-mc-reply-home-");
    const cfgStore = new (await import("../../parts/remote-commander/store.ts")).RemoteConfigStore(homeDir);
    const token = cfgStore.revealToken();

    const replyPosts: Array<{ auth: string; body: Record<string, unknown> }> = [];
    let failFirstReply = true;
    const phoneServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const send = (status: number, data: unknown) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(data));
      };
      if (req.method === "GET" && url.pathname === "/companion/ping") {
        send(200, { ok: true, service: "shellmind-mobile", contractVersion: 2, paired: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/companion/pair") {
        send(200, { ok: true, paired: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/companion/reply") {
        if (failFirstReply) {
          failFirstReply = false;
          send(503, { ok: false, error: "busy" });
          return;
        }
        replyPosts.push({ auth: String(req.headers.authorization || ""), body });
        send(200, { ok: true });
        return;
      }
      send(404, { ok: false });
    });
    await new Promise<void>((resolve) => phoneServer.listen(0, "127.0.0.1", () => resolve()));
    const phonePort = (phoneServer.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((resolve) => phoneServer.close(() => resolve())));

    const kernel = await createKernel({
      workspaceDir,
      homeDir,
      parts: [blueprintBoardPart, remoteCommanderPart, mobileCompanionPart],
      config: {
        enabled: true,
        lanPort: 0,
        companionHost: `127.0.0.1:${phonePort}`,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
      },
    });
    cleanups.push(() => kernel.dispose());

    const chassis = kernel.getChassis();
    const routes = chassis.getRoutes?.() ?? [];
    const pairRoute = routes.find((r) => r.suffix === "/remote/mobile/pair")!;
    const pairRes = { statusCode: 200, headers: {} as Record<string, string>, body: "", setHeader(k: string, v: string) { this.headers[k] = v; }, end(b?: string) { this.body = b || ""; } };
    await pairRoute.handler({
      req: { method: "POST", headers: { host: "127.0.0.1", authorization: `Bearer ${token}` }, socket: { remoteAddress: "127.0.0.1" }, body: { phoneHost: `127.0.0.1:${phonePort}` } },
      res: pairRes,
      url: new URL("http://127.0.0.1/api/workbench-v2/remote/mobile/pair"),
    });
    expect(pairRes.statusCode).toBe(200);

    // 1. Emit remote.reply -> proactive push to /companion/reply retries once after 1.5s on 503
    const replyPayload = {
      ok: true,
      status: "done",
      requestId: "req-push-1",
      mobileSessionId: "mob-1",
      dshSessionId: "life-1",
      sessionScope: "life",
      reply: "推送成功！",
      model: "deepseek-chat",
      completedAt: new Date().toISOString(),
    };
    chassis.emit("remote.reply", replyPayload);
    await waitFor(() => replyPosts.length === 1, 4500);
    expect(replyPosts[0].auth).toBe(`Bearer ${token}`);
    expect(replyPosts[0].body).toMatchObject({ requestId: "req-push-1", reply: "推送成功！" });

    // 2. GET /remote/replies exposed over :8952 LAN gateway
    const state = kernel.getChassis().getStateContributions?.()?.mobileCompanion?.() as { lanPort: number };
    expect(state.lanPort).toBeGreaterThan(0);
    const lanRes = await fetch(`http://127.0.0.1:${state.lanPort}/api/workbench-v2/remote/replies?requestId=req-push-1`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(lanRes.status).toBe(200);
    expect(await lanRes.json()).toMatchObject({ ok: true, status: "not_found", item: null });

    // 3. POST /remote/mobile/artifact accepts audioWavB64 cleanly
    const wavB64 = Buffer.from("RIFFdemoWAVEfmt ", "utf8").toString("base64");
    const artRes = await fetch(`http://127.0.0.1:${state.lanPort}/api/workbench-v2/remote/mobile/artifact`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ audioWavB64: wavB64, mimeType: "audio/wav", label: "手机语音片段", note: "测试录音" }),
    });
    expect(artRes.status).toBe(200);
    const artJson = (await artRes.json()) as { ok: boolean; audioFile?: string; entryFile?: string; mimeType?: string };
    expect(artJson.ok).toBe(true);
    expect(artJson.audioFile).toMatch(/^\.workbench\/preview\/mob-.*\.wav$/);
    expect(artJson.mimeType).toBe("audio/wav");
    expect(existsSync(join(workspaceDir, artJson.audioFile!))).toBe(true);
    expect(readFileSync(join(workspaceDir, artJson.entryFile!), "utf8")).toContain("<audio controls");
  });

  it("registers companion.brain & worker.errand Hydrogen default, handles delegate_errand with Flash fallback, deletes ephemeral session, and pushes remote.progress", async () => {
    const ws = makeTemp("wb-mob-errand-ws-");
    const homeDir = makeTemp("wb-mob-errand-home-");
    const token = "tok_test_errand_1";
    const progressPosts: Array<Record<string, unknown>> = [];

    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const url = req.url || "/";
        if (url === "/companion/ping") {
          res.end(JSON.stringify({ ok: true, service: "mobile-companion", contractVersion: 2, paired: true }));
          return;
        }
        if (url === "/companion/pair") {
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (url === "/companion/progress") {
          progressPosts.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (url === "/companion/exec") {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          res.end(JSON.stringify({ ok: true, actionId: body.actionId, guardState: "normal", text: "ok" }));
          return;
        }
        res.statusCode = 404;
        res.end();
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise<void>((r) => srv.close(() => r())));
    const phonePort = (srv.address() as { port: number }).port;

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const spawned: Array<{ roleId: string; cwd: string; model?: { provider?: string; model: string } }> = [];
    const deleted: string[] = [];
    const progressEvents: Array<Record<string, unknown>> = [];

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: {
        lanPort: 0,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
        sessionRuntime: {
          id: "dsh.session",
          name: "Mock DSH",
          isAvailable: () => true,
          spawn: async (opts: { roleId: string; cwd: string; model?: { provider?: string; model: string } }) => {
            const sid = `errand-${spawned.length + 1}`;
            spawned.push(opts);
            return { sessionId: sid, driverId: "dsh.session", roleId: opts.roleId };
          },
          send: async () => ({ accepted: true }),
          getState: async () => ({ cursor: 1, active: true, running: false }),
          waitForReply: async (sid: string) => {
            if (sid === "errand-1") {
              return {
                reason: "idle",
                cursor: 3,
                reply: "[外部 ACP 路由 Antigravity 调用异常] 429 RESOURCE_EXHAUSTED",
                pendingInput: null,
              };
            }
            // During errand-2, simulate worker calling wb_mobile bg_open
            await kernel.handleTool("wb_mobile", { op: "bg_open", app: "小红书" }, { role: "worker", roleId: "worker.errand", sessionId: sid });
            return {
              reason: "idle",
              cursor: 4,
              reply: "已对比 3 家报价：最低 ¥128（含早）。",
              model: "deepseek-flash",
              provider: "deepseek-account",
              pendingInput: null,
            };
          },
          deleteSession: async (sid: string) => {
            deleted.push(sid);
            return { ok: true, removedDirs: 1 };
          },
          stop: async () => {},
        },
      },
    });
    cleanups.push(() => kernel.dispose());

    const chassis = kernel.getChassis();
    chassis.on("remote.progress", (ev) => progressEvents.push(ev as Record<string, unknown>));

    // Verify companion.brain & worker.errand roles (worker.errand inherits host default model instead of hardcoded fictional model)
    const brainRole = chassis.getRoles().find((r) => r.id === "companion.brain");
    expect(brainRole).toMatchObject({ id: "companion.brain", category: "chat", name: "随身主脑", icon: "📱", color: "#a855f7", skipQa: true });
    expect(brainRole?.promptInjection).toContain("resumeAfterHandoff");
    expect(brainRole?.promptInjection).toContain("重抓最新页面快照");
    const errandRole = chassis.getRoles().find((r) => r.id === "worker.errand");
    expect(errandRole?.runtime.model).toBeUndefined();

    // 1. Offline phone returns phone_offline cleanly
    const offRes = (await kernel.handleTool(
      "wb_mobile",
      { op: "delegate_errand", goal: "查周末民宿价格", app: "小红书" },
      { role: "chat", roleId: "companion.brain" },
    )) as { ok: boolean; failureKind?: string };
    expect(offRes).toMatchObject({ ok: false, failureKind: "phone_offline" });

    // 2. Pair phone -> delegate_errand inherits host model first, falls back to deepseek-flash on 429, auto-closes app, deletes ephemeral sessions, pushes progress
    const routes = chassis.getRoutes?.() ?? [];
    const pairRoute = routes.find((r) => r.suffix === "/remote/mobile/pair")!;
    const pairRec = { statusCode: 200, headers: {} as Record<string, string>, body: "", setHeader(k: string, v: string) { this.headers[k] = v; }, end(b?: string) { this.body = b || ""; } };
    await pairRoute.handler({
      req: { method: "POST", headers: { host: "127.0.0.1", authorization: `Bearer ${token}` }, socket: { remoteAddress: "127.0.0.1" }, body: { phoneHost: `127.0.0.1:${phonePort}` } },
      res: pairRec,
      url: new URL("http://127.0.0.1/api/workbench-v2/remote/mobile/pair"),
    });
    expect(pairRec.statusCode).toBe(200);

    const okRes = (await kernel.handleTool(
      "wb_mobile",
      { op: "delegate_errand", goal: "查周末民宿价格", app: "小红书" },
      { role: "chat", roleId: "companion.brain" },
    )) as { ok: boolean; summary?: string; modelUsed?: string };
    expect(okRes).toMatchObject({ ok: true, modelUsed: "deepseek-flash" });
    expect(okRes.summary).toContain("¥128");
    expect(spawned[0].model).toBeUndefined();
    expect(spawned[1].model).toEqual({ provider: "deepseek-account", model: "deepseek-flash" });
    expect(deleted).toEqual(["errand-1", "errand-2"]);
    expect(progressEvents.some((e) => e.op === "bg_open" && e.backgroundAppActive === true && e.appName === "小红书")).toBe(true);
    expect(progressEvents.some((e) => (e.op === "mobile_close" || e.op === "bg_close") && e.backgroundAppActive === false)).toBe(true);
    await waitFor(() => progressPosts.length >= 2, 2000);
    expect(progressPosts.some((p) => p.appName === "小红书" && p.backgroundAppActive === true)).toBe(true);
  });

  it("never returns dead 127.0.0.1:18953 in candidates/devices, humanizes transport errors, persists deviceId, redirects :8952, proxies preview & dialogue, and splices timed-out queue items", async () => {
    const ws = makeTemp("wb-mob-defect24-ws-");
    const homeDir = makeTemp("wb-mob-defect24-home-");
    const token = "tok_test_defect24";
    const deadPort = await reserveFreePort();
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0, companionHost: `127.0.0.1:${deadPort}` }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [blueprintBoardPart, remoteCommanderPart, mobileCompanionPart],
      config: {
        enabled: true,
        lanPort: 0,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
      },
    });
    cleanups.push(() => kernel.dispose());

    const contrib = kernel.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib?.() as { lanPort: number }).lanPort;
    expect(lanPort).toBeGreaterThan(0);

    // 1. Dead 127.0.0.1:18953 must NOT appear in candidates or devices
    const discRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/discover`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as { found: string | null; candidates: string[]; devices: unknown[] };
    expect(discJson.found).toBeNull();
    expect(discJson.candidates).toEqual([]);
    expect(discJson.devices).toEqual([]);

    // 2. Humanized error when pairing to unreachable port (no raw ECONNREFUSED)
    const pairFailRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: `127.0.0.1:${deadPort}` }),
    });
    expect(pairFailRes.status).toBe(502);
    const pairFailJson = (await pairFailRes.json()) as { error: string };
    expect(pairFailJson.error).not.toMatch(/ECONNREFUSED/);
    expect(pairFailJson.error).toContain("ShellMind");

    // 3. Friendly 302 redirects on :8952
    for (const path of ["/", "/ui", "/remote", "/remote/ui", "/api/workbench-v2/remote"]) {
      const redirRes = await fetch(`http://127.0.0.1:${lanPort}${path}?token=abc`, { redirect: "manual" });
      expect(redirRes.status).toBe(302);
      expect(redirRes.headers.get("location")).toBe("/api/workbench-v2/remote/ui?token=abc");
    }

    // 4. Preview accessible via ?token= and Cookie dsh_wb_token on :8952 (non-loopback without token is 401)
    mkdirSync(join(ws, ".workbench", "preview"), { recursive: true });
    writeFileSync(join(ws, ".workbench", "preview", "demo.html"), "<h1>Mobile Preview OK</h1>", "utf8");
    await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", versionId: "v-mob", filePath: ".workbench/preview/demo.html", label: "演示页" },
      { role: "coordinator" },
    );
    const unauthPrev = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/preview?versionId=v-mob`, {
      headers: { "x-forwarded-for": "192.168.1.50" },
    });
    expect(unauthPrev.status).toBe(401);
    const tokPrev = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/preview?versionId=v-mob&token=${token}`, {
      headers: { "x-forwarded-for": "192.168.1.50" },
    });
    expect(tokPrev.status).toBe(200);
    expect(await tokPrev.text()).toContain("Mobile Preview OK");
    const cookiePrev = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/preview?versionId=v-mob`, {
      headers: { "x-forwarded-for": "192.168.1.50", cookie: `dsh_wb_token=${token}` },
    });
    expect(cookiePrev.status).toBe(200);

    // 5. /api/workbench-v2/remote/dialogue GET & POST over :8952
    const dlgPost = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/dialogue`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ target: "@coordinator", message: "手机端你好", actor: "human:mobile" }),
    });
    expect(dlgPost.status).toBe(200);
    const dlgGet = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/dialogue?target=@coordinator`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(dlgGet.status).toBe(200);
    const dlgJson = (await dlgGet.json()) as { items: Array<{ summary: string }> };
    expect(dlgJson.items.some((x) => x.summary === "手机端你好")).toBe(true);

    // 6. Queue timeout (before pairing :8953) splices timed-out action out of queue & appends timeline failure receipt
    await expect(
      kernel.handleTool("wb_mobile", { op: "bg_open", app: "Demo", allowQueueOffline: true, timeoutMs: 500 }, { role: "coordinator" }),
    ).rejects.toThrow(/超时/);
    const afterTimeoutState = contrib?.() as { pendingMobileActions: unknown[] };
    expect(afterTimeoutState.pendingMobileActions).toEqual([]);
    const events = kernel.getChassis().timeline.readAll();
    expect(events.some((e) => e.topic === "mobile" && e.summary.includes("超时"))).toBe(true);

    // 7. Pair with live phone persists deviceId & deviceName into independent mobile-companion.json (never polluting remote-commander.json)
    const livePhone = await startMockPhoneCompanion(token, { paired: true });
    const pairOk = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: livePhone.host }),
    });
    expect(pairOk.status).toBe(200);
    const ledger = JSON.parse(readFileSync(join(homeDir, "mobile-companion.json"), "utf8")) as {
      activeDeviceId: string;
      devices: Record<string, { deviceId: string; deviceName: string; paired: boolean }>;
    };
    expect(ledger.activeDeviceId).toBe("mock-phone-01");
    expect(ledger.devices["mock-phone-01"]).toMatchObject({
      deviceId: "mock-phone-01",
      deviceName: "ShellMind Test Phone",
      paired: true,
    });
    const rcDisk = JSON.parse(readFileSync(join(homeDir, "remote-commander.json"), "utf8")) as Record<string, unknown>;
    expect(rcDisk.companionDeviceId).toBeUndefined();
    expect(rcDisk.companionDeviceName).toBeUndefined();

    await livePhone.close();
    await expect(
      kernel.handleTool("wb_mobile", { op: "bg_open", app: "Demo", timeoutMs: 500 }, { role: "coordinator" }),
    ).rejects.toThrow(/ShellMind/);
    const eventsAfterDirectFail = kernel.getChassis().timeline.readAll();
    expect(eventsAfterDirectFail.some((e) => e.topic === "mobile" && e.summary.includes("直连执行 bg_open 失败"))).toBe(true);
  });

  it("prefers standard POST /mcp with op mapping & image->preview registration, falls back on 404, resets guardState:normal, supports dict manifest/displayName/app, atomic wakeCoordinator artifact + idempotencyKey, and :8952 /api/workbench-v2/dialogue compat", async () => {
    const ws1 = makeTemp("wb-mob-mcp-ws1-");
    const ws2 = makeTemp("wb-mob-mcp-ws2-");
    const homeDir = makeTemp("wb-mob-mcp-home-");
    const token = "tok_test_mcp_b1";
    const sampleB64 = Buffer.from("fake-jpeg-bytes", "utf8").toString("base64");

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    // Mock ShellMind phone server supporting POST /mcp + dict ops + displayName/app manifest + guardState transitions
    let mcpEnabled = true;
    let nextGuardState = "normal";
    const mcpToolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    const legacyExecCalls: Array<Record<string, unknown>> = [];

    const phoneSrv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const u = req.url || "/";
        if (u === "/companion/ping") {
          res.end(JSON.stringify({
            ok: true,
            service: "mobile-companion",
            contractVersion: 2,
            paired: true,
            guardState: nextGuardState,
            manifest: {
              name: "ShellMind MCP Phone",
              mcpPath: "/mcp",
              ops: {
                mobile_search: { summary: "搜索" },
                mobile_open: { summary: "打开" },
                mobile_snapshot: { summary: "快照" },
                mobile_act: { summary: "操作" },
              },
              savedRecipes: [{ id: "rec-1", displayName: "携程查机票" }],
              recentApps: [{ app: "小红书", packageName: "com.xingin.xhs" }],
            },
          }));
          return;
        }
        if (u === "/companion/pair") {
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (u === "/mcp") {
          if (!mcpEnabled) {
            res.statusCode = 404;
            res.end(JSON.stringify({ ok: false, error: "not found" }));
            return;
          }
          const rpc = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            id: string | number;
            params: { name: string; arguments: Record<string, unknown> };
          };
          mcpToolCalls.push(rpc.params);
          const payload = {
            ok: true,
            guardState: nextGuardState,
            packageName: "com.xingin.xhs",
            appName: "小红书",
            ...(nextGuardState !== "normal" ? { reason: "需要完成登录验证" } : { note: "mcp-ok" }),
          };
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [
                { type: "text", text: JSON.stringify(payload) },
                ...(rpc.params.name === "mobile_snapshot" ? [{ type: "image", data: sampleB64, mimeType: "image/jpeg" }] : []),
              ],
            },
          }));
          return;
        }
        if (u === "/companion/exec") {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
          legacyExecCalls.push(body);
          res.end(JSON.stringify({ ok: true, actionId: body.actionId, guardState: nextGuardState, text: "legacy-ok" }));
          return;
        }
        res.statusCode = 404;
        res.end();
      });
    });
    await new Promise<void>((r) => phoneSrv.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise<void>((r) => phoneSrv.close(() => r())));
    const phonePort = (phoneSrv.address() as { port: number }).port;

    const dialogueHitsWs2: Array<Record<string, unknown>> = [];

    const kernel1 = await createKernel({
      workspaceDir: ws1,
      homeDir,
      parts: [blueprintBoardPart, remoteCommanderPart, mobileCompanionPart],
      config: { enabled: true, lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel1.dispose());

    const kernel2 = await createKernel({
      workspaceDir: ws2,
      homeDir,
      parts: [blueprintBoardPart, remoteCommanderPart, mobileCompanionPart],
      config: { enabled: true, lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel2.dispose());

    // Register a mock /dialogue route on ws2 to verify atomic wakeCoordinator hits ws2 specifically
    kernel2.getChassis().registerRoute?.("/dialogue", async ({ req, res }) => {
      const body = (req as { body?: Record<string, unknown> }).body ?? {};
      dialogueHitsWs2.push(body);
      (res as { statusCode?: number; setHeader?: (k: string, v: string) => void; end?: (s: string) => void }).statusCode = 200;
      (res as { setHeader?: (k: string, v: string) => void }).setHeader?.("content-type", "application/json");
      (res as { end?: (s: string) => void }).end?.(JSON.stringify({ ok: true, target: body.target, sessionId: "coord-ws2-1", delivered: true }));
    });

    const contrib1 = kernel1.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib1?.() as { lanPort: number }).lanPort;

    // 1. Pair and verify dict ops + displayName + app manifest ingestion
    const pairRes = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: `127.0.0.1:${phonePort}` }),
    });
    expect(pairRes.status).toBe(200);
    const state1 = contrib1?.() as { mobileDevice: { manifest: { ops: string[]; savedRecipes: Array<{ displayName?: string }>; recentApps: Array<{ app?: string }> }; guardState: string }; companionSummary: string };
    expect(state1.mobileDevice.manifest.ops).toEqual(["mobile_search", "mobile_open", "mobile_snapshot", "mobile_act"]);
    expect(state1.mobileDevice.manifest.savedRecipes[0].displayName).toBe("携程查机票");
    expect(state1.mobileDevice.manifest.recentApps[0].app).toBe("小红书");
    expect(state1.companionSummary).toContain("携程查机票");
    expect(state1.companionSummary).toContain("小红书");

    // 2. Standard POST /mcp preferred + op alignment + native image/jpeg -> registerPreview
    const snapRes = (await kernel1.handleTool(
      "wb_mobile",
      { op: "bg_snapshot", registerPreview: true, previewLabel: "MCP截图" },
      { role: "coordinator" },
    )) as { ok: boolean; transport: string; images?: Array<{ mimeType: string; base64: string }>; preview?: { previewRegistered: boolean } };
    expect(snapRes.ok).toBe(true);
    expect(snapRes.transport).toBe("outbound-mcp");
    expect(mcpToolCalls[0].name).toBe("mobile_snapshot");
    expect(snapRes.images?.[0]).toEqual({ mimeType: "image/jpeg", base64: sampleB64 });
    expect(snapRes.preview?.previewRegistered).toBe(true);

    // Check remaining op mappings
    for (const [legacyOp, expectedMcp] of [
      ["bg_search", "mobile_search"],
      ["bg_open", "mobile_open"],
      ["bg_action", "mobile_act"],
      ["bg_act_batch", "mobile_act"],
      ["bg_catalog", "mobile_catalog"],
      ["bg_recipe", "mobile_recipe"],
      ["bg_close", "mobile_close"],
    ]) {
      await kernel1.handleTool("wb_mobile", { op: legacyOp }, { role: "coordinator" });
      expect(mcpToolCalls.at(-1)?.name).toBe(expectedMcp);
    }

    // 3. guardState captcha_or_login -> handoffTarget object + string handoffPackage, then resets back to normal cleanly
    nextGuardState = "captcha_or_login";
    const hRes = (await kernel1.handleTool("wb_mobile", { op: "bg_handoff_human", packageName: "com.xingin.xhs", app: "小红书" }, { role: "coordinator" })) as {
      guardState: string;
      handoffTarget?: { packageName: string; appName: string; guardState: string; reason: string };
      handoffPackage?: string;
    };
    expect(mcpToolCalls.at(-1)?.name).toBe("mobile_handoff");
    expect(hRes.guardState).toBe("captcha_or_login");
    expect(hRes.handoffTarget).toMatchObject({ packageName: "com.xingin.xhs", appName: "小红书", guardState: "captcha_or_login" });
    expect(hRes.handoffPackage).toBe("com.xingin.xhs");
    expect((contrib1?.() as { mobileDevice: { guardState: string } }).mobileDevice.guardState).toBe("captcha_or_login");

    nextGuardState = "normal";
    await kernel1.handleTool("wb_mobile", { op: "mobile_snapshot" }, { role: "coordinator" });
    expect((contrib1?.() as { mobileDevice: { guardState: string } }).mobileDevice.guardState).toBe("normal");

    // 4. Automatic smooth fallback to /companion/exec when /mcp returns 404
    mcpEnabled = false;
    const fbRes = (await kernel1.handleTool("wb_mobile", { op: "bg_open", app: "淘宝" }, { role: "coordinator" })) as { ok: boolean; transport: string };
    expect(fbRes).toMatchObject({ ok: true, transport: "outbound-8953" });
    expect(legacyExecCalls).toHaveLength(1);

    // 5. POST /remote/mobile/artifact routes by explicit body.workspaceDir, atomically wakes @coordinator, and deduplicates by idempotencyKey
    const art1 = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/artifact`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        workspaceDir: ws2,
        imageJpegB64: sampleB64,
        label: "手绘草图",
        wakeCoordinator: true,
        wakeText: "按这张草图调整布局",
        idempotencyKey: "art-idem-99",
      }),
    });
    expect(art1.status).toBe(200);
    const art1Json = (await art1.json()) as { ok: boolean; workspaceDir: string; coordinatorWoken: boolean; coordinatorSessionId?: string; assetId: string; duplicate?: boolean };
    expect(art1Json).toMatchObject({ ok: true, workspaceDir: ws2, coordinatorWoken: true, coordinatorSessionId: "coord-ws2-1" });
    expect(art1Json.duplicate).toBeUndefined();
    expect(dialogueHitsWs2).toHaveLength(1);
    expect(String(dialogueHitsWs2[0].message)).toContain("按这张草图调整布局");
    expect(String(dialogueHitsWs2[0].actor)).toBe("human:mobile");

    // Duplicate idempotencyKey returns cached result without re-waking coordinator
    const art2 = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile/artifact`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        workspaceDir: ws2,
        imageJpegB64: sampleB64,
        label: "手绘草图",
        wakeCoordinator: true,
        wakeText: "按这张草图调整布局",
        idempotencyKey: "art-idem-99",
      }),
    });
    const art2Json = (await art2.json()) as { ok: boolean; assetId: string; duplicate?: boolean };
    expect(art2Json).toMatchObject({ ok: true, assetId: art1Json.assetId, duplicate: true });
    expect(dialogueHitsWs2).toHaveLength(1);

    // 6. :8952 transparent compat forwarding /api/workbench-v2/dialogue -> /api/workbench-v2/remote/dialogue (no 404)
    const compatDlg = await fetch(`http://127.0.0.1:${lanPort}/api/workbench-v2/dialogue?workspaceDir=${encodeURIComponent(ws2)}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ target: "@coordinator", message: "旧端兼容消息", actor: "shellmind" }),
    });
    expect(compatDlg.status).toBe(200);
    const compatJson = (await compatDlg.json()) as { ok: boolean; sessionId?: string };
    expect(compatJson).toMatchObject({ ok: true, sessionId: "coord-ws2-1" });
    expect(dialogueHitsWs2).toHaveLength(2);
  });

  it("migrates legacy companion fields once into mobile-companion.json, survives RemoteConfigStore rewrites, isolates USB/LAN/Hotspot/Tailscale slots, and invalidates dead endpoints while keeping identity", async () => {
    const homeDir = makeTemp("wb-mob-ledger-home-");
    const { RemoteConfigStore } = await import("../../parts/remote-commander/store.ts");
    const token = "tok_ledger_migration_01";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({
        version: 1,
        enabled: false,
        token,
        companionHost: "192.168.43.1:8953",
        companionDeviceId: "dev-mig-01",
        companionDeviceName: "My Android Phone",
      }),
      "utf8",
    );

    const cfgReader = {
      snapshot: () => {
        const disk = JSON.parse(readFileSync(join(homeDir, "remote-commander.json"), "utf8")) as Record<string, unknown>;
        return {
          companionPort: 8953,
          legacyCompanionHost: typeof disk.companionHost === "string" ? disk.companionHost : "",
          legacyDeviceId: typeof disk.companionDeviceId === "string" ? disk.companionDeviceId : "",
          legacyDeviceName: typeof disk.companionDeviceName === "string" ? disk.companionDeviceName : "",
        };
      },
    };

    const ledgerStore = createCompanionStore(homeDir, cfgReader);
    const migrated = ledgerStore.getActiveDevice()!;
    expect(migrated).toMatchObject({
      deviceId: "dev-mig-01",
      deviceName: "My Android Phone",
      paired: true,
    });
    expect(migrated.endpoints.hotspot).toBe("192.168.43.1:8953");
    expect(existsSync(join(homeDir, "mobile-companion.json"))).toBe(true);

    // Add USB, LAN, and Tailscale endpoints — slots never overwrite each other
    ledgerStore.upsertDevice({ deviceId: "dev-mig-01", endpoint: "127.0.0.1:18953", transportHint: "usb" });
    ledgerStore.upsertDevice({ deviceId: "dev-mig-01", endpoint: "192.168.1.55:8953", transportHint: "lan" });
    ledgerStore.upsertDevice({ deviceId: "dev-mig-01", endpoint: "100.88.2.9:8953", transportHint: "tailscale" });
    const full = ledgerStore.getDevice("dev-mig-01")!;
    expect(full.endpoints).toEqual({
      usb: "127.0.0.1:18953",
      lan: ["192.168.1.55:8953"],
      hotspot: "192.168.43.1:8953",
      tailscale: "100.88.2.9:8953",
    });

    // RemoteConfigStore.updateConfig rewrites remote-commander.json completely (stripping legacy keys) -> mobile-companion.json stays intact
    const rcStore = new RemoteConfigStore(homeDir);
    rcStore.updateConfig({ enabled: true });
    const rcDisk = JSON.parse(readFileSync(join(homeDir, "remote-commander.json"), "utf8")) as Record<string, unknown>;
    expect(rcDisk.companionHost).toBeUndefined();
    const afterRewrite = createCompanionStore(homeDir, cfgReader).getDevice("dev-mig-01")!;
    expect(afterRewrite.paired).toBe(true);
    expect(afterRewrite.endpoints.hotspot).toBe("192.168.43.1:8953");
    expect(afterRewrite.endpoints.usb).toBe("127.0.0.1:18953");

    // Dead temporary endpoint is invalidated while paired identity & remaining slots survive
    ledgerStore.invalidateEndpoint("dev-mig-01", "192.168.1.55:8953");
    const afterInvalid = ledgerStore.getDevice("dev-mig-01")!;
    expect(afterInvalid.paired).toBe(true);
    expect(afterInvalid.deviceId).toBe("dev-mig-01");
    expect(afterInvalid.endpoints.lan).toEqual([]);
    expect(afterInvalid.endpoints.hotspot).toBe("192.168.43.1:8953");
    expect(classifyEndpointSlot("100.100.1.2:8953")).toBe("tailscale");
  });

  it("opens companion LAN gateway & UDP responder by default even when remote-commander.json has enabled: false", async () => {
    const ws = makeTemp("wb-mob-default-open-ws-");
    const homeDir = makeTemp("wb-mob-default-open-home-");
    const token = "tok_default_open_8952";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: false, token, lanPort: 0 }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const slice = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanListening: boolean;
      lanPort: number;
      companionLinkState: { status: string };
    };
    expect(slice.lanListening).toBe(true);
    expect(slice.lanPort).toBeGreaterThan(0);
    expect(slice.companionLinkState.status).toBe("unpaired");

    const pingRes = await fetch(`http://127.0.0.1:${slice.lanPort}/api/workbench-v2/remote/ping`);
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toMatchObject({ ok: true, lanListening: true, lanPort: slice.lanPort });
  });

  it("supports bidirectional 1-tap approval (Direction A & Direction B one-time consume + rate/queue guard) and symmetric 6-digit timed code with 5-attempt circuit breaker", async () => {
    const ws = makeTemp("wb-mob-bidir-ws-");
    const homeDir = makeTemp("wb-mob-bidir-home-");
    const token = "tok_bidir_pair_2026";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: false, token, lanPort: 0 }),
      "utf8",
    );

    // Mock phone supporting Direction A (/companion/pair/request & /companion/pair/status)
    let dirAMode: "approve" | "404" = "approve";
    let dirAPolls = 0;
    const dirAReceived: Array<Record<string, unknown>> = [];
    const mockPhone = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const u = new URL(req.url || "/", "http://127.0.0.1");
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (u.pathname === "/companion/ping") {
        res.end(JSON.stringify({ ok: true, service: "shellmind-mobile", contractVersion: 2, deviceId: "dirA-phone-01", deviceName: "ShellMind 随身外骨骼", paired: dirAPolls >= 1 }));
        return;
      }
      if (u.pathname === "/companion/pair/request") {
        if (dirAMode === "404") {
          res.statusCode = 404;
          res.end(JSON.stringify({ ok: false, error: "not found" }));
          return;
        }
        dirAReceived.push(body);
        res.end(JSON.stringify({ ok: true, status: "pending", deviceId: "dirA-phone-01", deviceName: "ShellMind 随身外骨骼" }));
        return;
      }
      if (u.pathname === "/companion/pair/status") {
        dirAPolls += 1;
        res.end(JSON.stringify({ ok: true, status: "approved", deviceId: "dirA-phone-01", deviceName: "ShellMind 随身外骨骼" }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });
    await new Promise<void>((r) => mockPhone.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise<void>((r) => mockPhone.close(() => r())));
    const phonePort = (mockPhone.address() as { port: number }).port;

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableOutboundLoop: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const contrib = kernel.getChassis().getStateContributions?.().mobileCompanion;
    const lanPort = (contrib?.() as { lanPort: number }).lanPort;
    const base = `http://127.0.0.1:${lanPort}/api/workbench-v2/remote/mobile`;
    const pairEvents: Array<Record<string, unknown>> = [];
    kernel.getChassis().on("mobile.pair_request", (ev) => pairEvents.push(ev as Record<string, unknown>));

    // --- Direction A: 404 fallback hint ---
    dirAMode = "404";
    const oldRes = await fetch(`${base}/pair/initiate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: `127.0.0.1:${phonePort}` }),
    });
    expect(oldRes.status).toBe(200);
    expect(await oldRes.json()).toMatchObject({ ok: false, fallbackToCode: true });

    // --- Direction A: 1-tap approval succeeds & persists to mobile-companion.json ---
    dirAMode = "approve";
    const initRes = await fetch(`${base}/pair/initiate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost: `127.0.0.1:${phonePort}`, deviceName: "ShellMind 随身外骨骼" }),
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { ok: boolean; requestId: string; verifyCode: string };
    expect(initJson.ok).toBe(true);
    expect(initJson.verifyCode).toMatch(/^\d{4}$/);
    expect(dirAReceived[0]).toMatchObject({
      requestId: initJson.requestId,
      verifyCode: initJson.verifyCode,
      hubToken: token,
      lanPort,
    });

    await waitFor(() => {
      const s = contrib?.() as { companionLinkState?: { status: string; deviceId: string } };
      return s?.companionLinkState?.status === "connected" && s.companionLinkState.deviceId === "dirA-phone-01";
    }, 4000);
    const ledgerAfterA = JSON.parse(readFileSync(join(homeDir, "mobile-companion.json"), "utf8")) as {
      devices: Record<string, { paired: boolean }>;
    };
    expect(ledgerAfterA.devices["dirA-phone-01"]?.paired).toBe(true);

    // --- Direction B: Phone initiates -> PC pending -> decide allow -> ONE-TIME credential read ---
    const reqIdB = "req-dirB-001";
    const bReq = await fetch(`${base}/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: reqIdB,
        deviceId: "dirB-phone-02",
        deviceName: "Pocket Exo",
        verifyCode: "4829",
        companionPort: 8953,
        companionUrls: ["192.168.43.1:8953"],
      }),
    });
    expect(bReq.status).toBe(200);
    expect(pairEvents.some((e) => e.requestId === reqIdB && e.verifyCode === "4829")).toBe(true);

    const bPend = await fetch(`${base}/pair/status?requestId=${reqIdB}`);
    expect(bPend.status).toBe(200);
    expect(await bPend.json()).toMatchObject({ ok: true, status: "pending", verifyCode: "4829" });

    // Non-loopback /pair/decide is strictly forbidden
    const routes = kernel.getChassis().getRoutes?.() ?? [];
    const decideRoute = routes.find((r) => r.suffix === "/remote/mobile/pair/decide")!;
    const spoofDecide = { statusCode: 0, body: "", setHeader() {}, end(b?: string) { this.body = b || ""; } };
    await decideRoute.handler({
      req: { method: "POST", headers: { host: "192.168.1.5:8952", authorization: `Bearer ${token}` }, socket: { remoteAddress: "192.168.1.99" }, body: { requestId: reqIdB, decision: "approved" } },
      res: spoofDecide,
      url: new URL("http://192.168.1.5:8952/api/workbench-v2/remote/mobile/pair/decide"),
    });
    expect(spoofDecide.statusCode).toBe(403);

    // Localhost decides approved
    const bDecide = await fetch(`${base}/pair/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: reqIdB, decision: "approved" }),
    });
    expect(bDecide.status).toBe(200);

    // First status fetch delivers hubToken once
    const bFirst = await fetch(`${base}/pair/status?requestId=${reqIdB}`);
    expect(bFirst.status).toBe(200);
    const bFirstJson = (await bFirst.json()) as { ok: boolean; status: string; hubToken: string; hubUrls: string[]; desktopName: string };
    expect(bFirstJson).toMatchObject({ ok: true, status: "approved", hubToken: token });
    expect(Array.isArray(bFirstJson.hubUrls)).toBe(true);
    expect(typeof bFirstJson.desktopName).toBe("string");

    // Second fetch of same requestId MUST fail (destroyed after first read)
    const bSecond = await fetch(`${base}/pair/status?requestId=${reqIdB}`);
    expect(bSecond.status).toBe(404);

    // Direction B pending queue cap (max 3) & rate limit (<= 5/min per IP)
    for (let i = 1; i <= 3; i += 1) {
      const r = await fetch(`${base}/pair/request`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: `q-cap-${i}`, deviceId: `dev-cap-${i}`, deviceName: `Phone ${i}`, verifyCode: `100${i}` }),
      });
      expect(r.status).toBe(200);
    }
    const overQueue = await fetch(`${base}/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "q-cap-4", deviceId: "dev-cap-4", deviceName: "Phone 4", verifyCode: "1004" }),
    });
    expect(overQueue.status).toBe(429);

    // 6th call from same IP within 1 minute hits rate limit 429
    const rateLimited = await fetch(`${base}/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "q-cap-5", deviceId: "dev-cap-5", deviceName: "Phone 5", verifyCode: "1005" }),
    });
    expect(rateLimited.status).toBe(429);

    // --- Symmetric 6-digit timed pairing code (5 attempts circuit breaker + one-time consume) ---
    const gen1 = await fetch(`${base}/pair/code/generate`, { method: "POST" });
    expect(gen1.status).toBe(200);
    const gen1Json = (await gen1.json()) as { ok: boolean; pairingCode: string; expiresInSec: number };
    expect(gen1Json.pairingCode).toMatch(/^\d{6}$/);
    expect(gen1Json.expiresInSec).toBe(300);

    const wrongCode = gen1Json.pairingCode === "000000" ? "111111" : "000000";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const wr = await fetch(`${base}/pair/code`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pairingCode: wrongCode, deviceId: "phone-code-1" }),
      });
      expect(wr.status).toBe(403);
      const wj = (await wr.json()) as { invalidated?: boolean; remainingAttempts?: number };
      if (attempt === 5) expect(wj.invalidated).toBe(true);
      else expect(wj.remainingAttempts).toBe(5 - attempt);
    }
    // Even the original valid code is now invalidated after 5 failures
    const afterBreaker = await fetch(`${base}/pair/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: gen1Json.pairingCode, deviceId: "phone-code-1" }),
    });
    expect(afterBreaker.status).toBe(403);

    // Regenerate fresh code -> succeeds once and consumes immediately
    const gen2 = await fetch(`${base}/pair/code/generate`, { method: "POST" });
    const gen2Json = (await gen2.json()) as { pairingCode: string };
    const codeOk = await fetch(`${base}/pair/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pairingCode: gen2Json.pairingCode,
        deviceId: "phone-code-ok",
        deviceName: "Code Paired Phone",
        companionPort: 8953,
        companionUrls: ["192.168.1.77:8953"],
      }),
    });
    expect(codeOk.status).toBe(200);
    expect(await codeOk.json()).toMatchObject({ ok: true, hubToken: token });

    // Second submission with same code fails (one-time consume)
    const codeReplay = await fetch(`${base}/pair/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: gen2Json.pairingCode, deviceId: "phone-code-ok" }),
    });
    expect(codeReplay.status).toBe(403);
  });

  it("parses mojibake Simplified Chinese GBK arp -a output, filters virtual NICs/198.18.0.0/15, and browses _shellmind._tcp.local. mDNS dynamic ports", async () => {
    // 1. Simplified Chinese GBK mojibake in UTF-8 + multicast/broadcast/Fake-IP filtering
    const gbkMojibakeArp = [
      "ӿ: 192.168.43.100 --- 0x12",
      "  Internet ַ         ַ              ",
      "  192.168.43.1          aa-bb-cc-dd-ee-01     ̬",
      "  192.168.43.255        ff-ff-ff-ff-ff-ff     ̬",
      "  192.168.43.42         02-11-22-33-44-55     ̬",
      "  224.0.0.22            01-00-5e-00-00-16     ̬",
      "  198.18.0.1            00-15-5d-01-02-03     ̬",
      "  198.19.1.5            00-15-5d-01-02-04     ̬",
      "  192.168.43.100        02-aa-bb-cc-dd-ee     ̬",
      "  192.168.43.88         00-00-00-00-00-00     incomplete",
    ].join("\r\n");
    const parsed = parseArpNeighbors(gbkMojibakeArp, { ownIps: new Set(["192.168.43.100"]) });
    expect(parsed).toEqual(["192.168.43.1", "192.168.43.42"]);
    expect(isFakeIp19818("198.18.0.1")).toBe(true);
    expect(isFakeIp19818("198.19.255.1")).toBe(true);
    expect(isFakeIp19818("198.20.0.1")).toBe(false);
    expect(isVirtualNicName("Clash Meta Wintun")).toBe(true);
    expect(isVirtualNicName("vEthernet (WSL)")).toBe(true);
    expect(isVirtualNicName("WLAN")).toBe(false);

    // 2. _shellmind._tcp.local. mDNS dynamic port discovery over live UDP
    const phone = await startMockPhoneCompanion("tok_mdns_dyn", { paired: false });
    const mdnsResponder = dgram.createSocket("udp4");
    await new Promise<void>((r) => mdnsResponder.bind(0, "127.0.0.1", r));
    const mdnsTestPort = mdnsResponder.address().port;
    cleanups.push(() => new Promise<void>((r) => { try { mdnsResponder.close(() => r()); } catch { r(); } }));

    const encodeName = (fqdn: string) => {
      const chunks: Buffer[] = [];
      for (const lbl of fqdn.replace(/\.+$/, "").split(".")) {
        const b = Buffer.from(lbl, "utf8");
        chunks.push(Buffer.from([b.length]), b);
      }
      chunks.push(Buffer.from([0]));
      return Buffer.concat(chunks);
    };
    const encodeRr = (name: string, type: number, rdata: Buffer) => {
      const meta = Buffer.alloc(10);
      meta.writeUInt16BE(type, 0);
      meta.writeUInt16BE(1, 2);
      meta.writeUInt32BE(120, 4);
      meta.writeUInt16BE(rdata.length, 8);
      return Buffer.concat([encodeName(name), meta, rdata]);
    };
    const buildShellMindAnnounce = (dynamicPort: number) => {
      const inst = "shellmind-phone._shellmind._tcp.local.";
      const hostFqdn = "shellmind-phone.local.";
      const hdr = Buffer.alloc(12);
      hdr.writeUInt16BE(0, 0);
      hdr.writeUInt16BE(0x8400, 2);
      hdr.writeUInt16BE(0, 4);
      hdr.writeUInt16BE(1, 6);
      hdr.writeUInt16BE(0, 8);
      hdr.writeUInt16BE(2, 10);
      const srvHead = Buffer.alloc(6);
      srvHead.writeUInt16BE(0, 0);
      srvHead.writeUInt16BE(0, 2);
      srvHead.writeUInt16BE(dynamicPort, 4);
      const srvRdata = Buffer.concat([srvHead, encodeName(hostFqdn)]);
      const aRdata = Buffer.from([127, 0, 0, 1]);
      return Buffer.concat([
        hdr,
        encodeRr("_shellmind._tcp.local.", 12, encodeName(inst)),
        encodeRr(inst, 33, srvRdata),
        encodeRr(hostFqdn, 1, aRdata),
      ]);
    };

    const sampleAnnounce = buildShellMindAnnounce(phone.port);
    const parsedMdns = parseMdnsServiceRecords(sampleAnnounce, "_shellmind._tcp.local.", "127.0.0.1");
    expect(parsedMdns).toHaveLength(1);
    expect(parsedMdns[0]).toMatchObject({ host: `127.0.0.1:${phone.port}`, port: phone.port });
    expect(buildMdnsBrowsePacket("_shellmind._tcp.local.").length).toBeGreaterThan(12);

    mdnsResponder.on("message", (_msg, rinfo) => {
      mdnsResponder.send(sampleAnnounce, rinfo.port, rinfo.address);
    });

    const ws = makeTemp("wb-mob-mdns-browse-ws-");
    const homeDir = makeTemp("wb-mob-mdns-browse-home-");
    writeFileSync(join(homeDir, "remote-commander.json"), JSON.stringify({ version: 1, enabled: false, token: "tok_mdns_dyn", lanPort: 0 }), "utf8");
    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [mobileCompanionPart],
      config: {
        lanPort: 0,
        companionPort: 19999, // Intentionally different from phone.port to prove dynamic SRV port works
        mdnsPort: mdnsTestPort,
        mdnsQueryTarget: "127.0.0.1",
        enableMdnsInTest: true,
        disableMdnsResponder: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
        disableAdb: true,
      },
    });
    cleanups.push(() => kernel.dispose());

    const s = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as { lanPort: number };
    const discRes = await fetch(`http://127.0.0.1:${s.lanPort}/api/workbench-v2/remote/mobile/discover`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer tok_mdns_dyn" },
      body: JSON.stringify({}),
    });
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as { found: string; devices: Array<{ host: string; stage?: string; paired: boolean }> };
    const mdnsFound = discJson.devices.find((d) => d.host === `127.0.0.1:${phone.port}`);
    expect(mdnsFound).toBeDefined();
    expect(mdnsFound).toMatchObject({ host: `127.0.0.1:${phone.port}`, stage: "mdns", paired: false });
  });

  it("relays full equivalent routes (/remote/command, /remote/approve, /remote/mobile/artifact, /remote/dialogue GET+POST, /remote/replies?requestId, /remote/state) over outbox/inbox", async () => {
    const ws = makeTemp("wb-mob-relay-all-ws-");
    const homeDir = makeTemp("wb-mob-relay-all-home-");
    const token = "tok_relay_equiv_99";
    const phone = await startMockPhoneCompanion(token, { paired: true });
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: false, token, lanPort: 0, companionHost: phone.host }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [blueprintBoardPart, remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const sampleB64 = Buffer.from("mini-jpeg", "utf8").toString("base64");
    phone.setOutbox([
      { reqId: "r-cmd", payload: { path: "/remote/command", method: "POST", body: { text: "进度", senderId: "phone" } } },
      { reqId: "r-apr", payload: { path: "/remote/approve", method: "POST", body: { approvalId: "apr-none", decision: "approved" } } },
      { reqId: "r-art", payload: { path: "/remote/mobile/artifact", method: "POST", body: { imageJpegB64: sampleB64, label: "中继实拍" } } },
      { reqId: "r-dlg-post", payload: { path: "/remote/dialogue", method: "POST", body: { target: "@coordinator", message: "中继对话测试" } } },
      { reqId: "r-dlg-get", payload: { path: "/remote/dialogue?target=@coordinator&limit=5" } },
      { reqId: "r-rep", payload: { path: "/api/workbench-v2/remote/replies?requestId=req-xyz" } },
      { reqId: "r-state", payload: { path: "/remote/state?sinceSeq=0" } },
    ]);

    await waitFor(() => phone.inboxItems.length >= 7, 6000);
    const byId = new Map(phone.inboxItems.map((i) => [String(i.reqId), i]));
    expect(byId.get("r-cmd")).toMatchObject({ ok: true, status: 200 });
    expect(byId.get("r-apr")).toMatchObject({
      ok: true,
      status: 200,
      data: { ok: true, approvalId: "apr-none", decision: "approved" },
    });
    expect(byId.get("r-art")).toMatchObject({ ok: true, status: 200 });
    expect(byId.get("r-dlg-post")).toMatchObject({ ok: true, status: 200 });
    expect(byId.get("r-dlg-get")).toMatchObject({ ok: true, status: 200 });
    expect(Array.isArray((byId.get("r-dlg-get")?.data as { items?: unknown[] })?.items)).toBe(true);
    expect(byId.get("r-rep")).toMatchObject({ ok: true, status: 200, data: { ok: true, status: "not_found", item: null } });
    expect(byId.get("r-state")).toMatchObject({ ok: true, status: 200 });
    expect((byId.get("r-state")?.data as { companionLinkState?: { status: string } })?.companionLinkState?.status).toBe("connected");
  });

  it("records hubLanPort/hubOrigin on explicit pair and skips silent hubUrl hijack when phone is actively bound to another local workbench port", async () => {
    const ws = makeTemp("wb-mob-no-hijack-ws-");
    const homeDir = makeTemp("wb-mob-no-hijack-home-");
    const token = "tok_no_hijack_42";

    // Mock phone that reports an active serviceUrl pointing to another local port (8952)
    let reportedServiceUrl = "http://127.0.0.1:8952/api/workbench-v2/remote";
    let reportedHubConnected = true;
    const pairCalls: Array<Record<string, unknown>> = [];
    let outboxPolls = 0;

    const phoneServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const u = new URL(req.url || "/", "http://127.0.0.1");
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.method === "GET" && u.pathname === "/companion/ping") {
        res.statusCode = 200;
        res.end(JSON.stringify({
          ok: true,
          service: "shellmind-mobile",
          deviceId: "phone-nohijack",
          deviceName: "Phone-Demo-01",
          paired: true,
          serviceUrl: reportedServiceUrl,
          hubConnected: reportedHubConnected,
        }));
        return;
      }
      if (req.method === "POST" && u.pathname === "/companion/pair") {
        pairCalls.push(body);
        if (typeof body.hubUrl === "string" && body.hubUrl) reportedServiceUrl = body.hubUrl;
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, paired: true }));
        return;
      }
      if (req.method === "GET" && u.pathname === "/companion/outbox") {
        outboxPolls += 1;
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, requests: [] }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });
    await new Promise<void>((r) => phoneServer.listen(0, "127.0.0.1", r));
    const phonePort = (phoneServer.address() as { port: number }).port;
    const phoneHost = `127.0.0.1:${phonePort}`;
    cleanups.push(() => new Promise<void>((r) => phoneServer.close(() => r())));

    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );
    writeFileSync(
      join(homeDir, "mobile-companion.json"),
      JSON.stringify({
        version: 1,
        pcDeviceId: "pc-test-nohijack",
        activeDeviceId: "phone-nohijack",
        devices: {
          "phone-nohijack": {
            deviceId: "phone-nohijack",
            deviceName: "Phone-Demo-01",
            paired: true,
            hubLanPort: 8952,
            hubOrigin: "http://127.0.0.1:8952",
            endpoints: { usb: "", lan: [phoneHost], hotspot: "", tailscale: "" },
          },
        },
      }),
      "utf8",
    );

    // Secondary workbench starts on a dynamic port (!= 8952) with outbound loop enabled
    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const st = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as { lanPort: number };
    expect(st.lanPort).toBeGreaterThan(0);
    expect(st.lanPort).not.toBe(8952);

    // Wait past initial outbound probe tick: MUST NOT silently push hubUrl or hijack outbox
    await new Promise((r) => setTimeout(r, 350));
    expect(pairCalls).toHaveLength(0);
    expect(outboxPolls).toBe(0);

    // Explicit manual pair DOES push new hubUrl and records this workbench's hubLanPort/hubOrigin in ledger
    const manualRes = await fetch(`http://127.0.0.1:${st.lanPort}/api/workbench-v2/remote/mobile/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ phoneHost }),
    });
    expect(manualRes.status).toBe(200);
    expect(pairCalls.length).toBeGreaterThanOrEqual(1);
    const ledger = JSON.parse(readFileSync(join(homeDir, "mobile-companion.json"), "utf8")) as {
      devices: Record<string, { hubLanPort?: number; hubOrigin?: string }>;
    };
    expect(ledger.devices["phone-nohijack"]?.hubLanPort).toBe(st.lanPort);
    expect(ledger.devices["phone-nohijack"]?.hubOrigin).toContain(`:${st.lanPort}`);
  });

  it("pairs directly using startup precomputed 6-digit code and returns full bootstrapBundle across code exchange, pair/status, and /mobile/bootstrap-bundle", async () => {
    const sharedHub = (globalThis as Record<symbol, { pairRateLimits?: Map<string, unknown>; inboundPairRequests?: Map<string, unknown> } | undefined>)[
      Symbol.for("dsh-workbench-v2.mobile-companion.hub")
    ];
    sharedHub?.pairRateLimits?.clear();
    sharedHub?.inboundPairRequests?.clear();

    const ws = makeTemp("wb-precomp-ws-");
    const homeDir = makeTemp("wb-precomp-home-");
    const token = "tok_precomputed_bundle_061";
    writeFileSync(
      join(homeDir, "remote-commander.json"),
      JSON.stringify({ version: 1, enabled: true, token, lanPort: 0 }),
      "utf8",
    );

    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart, mobileCompanionPart],
      config: { lanPort: 0, disableLanDiscovery: true, disableUdpResponder: true },
    });
    cleanups.push(() => kernel.dispose());

    const st = kernel.getChassis().getStateContributions?.().mobileCompanion?.() as {
      lanPort: number;
      precomputedPairCode: string;
    };
    expect(st.lanPort).toBeGreaterThan(0);
    expect(st.precomputedPairCode).toMatch(/^\d{6}$/);

    const gatewayBase = `http://127.0.0.1:${st.lanPort}/api/workbench-v2`;

    // 1. Save optional remoteWebUrl via loopback endpoint
    const saveRemote = await fetch(`${gatewayBase}/mobile/remote-web-url`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ remoteWebUrl: "https://remote.example.test/desktop" }),
    });
    expect(saveRemote.status).toBe(200);
    const passRes = await fetch(`${gatewayBase}/mobile/precomputed-pass`);
    expect(passRes.status).toBe(200);
    const passJson = (await passRes.json()) as {
      ok: boolean;
      precomputedPairCode: string;
      precomputedExpiresAt: string;
      hostName: string;
      lanUrl: string;
      remoteWebUrl: string;
    };
    expect(passJson.ok).toBe(true);
    expect(passJson.precomputedPairCode).toBe(st.precomputedPairCode);
    expect(passJson.remoteWebUrl).toBe("https://remote.example.test/desktop");
    expect(passJson.lanUrl).toContain(`:${st.lanPort}`);

    // 2. Pair immediately with precomputed 6-digit code without clicking generate -> returns full bootstrapBundle
    const pairCodeRes = await fetch(`${gatewayBase}/remote/mobile/pair/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pairingCode: passJson.precomputedPairCode,
        deviceId: "phone-precomp-1",
        deviceName: "Precomp Phone",
      }),
    });
    expect(pairCodeRes.status).toBe(200);
    const pairCodeJson = (await pairCodeRes.json()) as {
      ok: boolean;
      hubToken: string;
      bootstrapBundle: {
        hostName: string;
        lanUrl: string;
        apiToken: string;
        remoteWebUrl: string;
        precomputedPairCode: string;
      };
    };
    expect(pairCodeJson.ok).toBe(true);
    expect(pairCodeJson.hubToken).toBe(token);
    expect(pairCodeJson.bootstrapBundle).toMatchObject({
      hostName: passJson.hostName,
      lanUrl: passJson.lanUrl,
      apiToken: token,
      remoteWebUrl: "https://remote.example.test/desktop",
    });
    expect(pairCodeJson.bootstrapBundle.precomputedPairCode).toMatch(/^\d{6}$/);
    expect(pairCodeJson.bootstrapBundle.precomputedPairCode).not.toBe(passJson.precomputedPairCode);

    // 3. Approval handshake (/pair/request -> /pair/decide -> /pair/status) also delivers bootstrapBundle
    const reqId = "req-bundle-approve-1";
    const reqRes = await fetch(`${gatewayBase}/remote/mobile/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: reqId, deviceId: "phone-precomp-2", deviceName: "Second Phone" }),
    });
    expect(reqRes.status).toBe(200);

    const decRes = await fetch(`${gatewayBase}/remote/mobile/pair/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: reqId, decision: "approved" }),
    });
    expect(decRes.status).toBe(200);
    const decJson = (await decRes.json()) as { ok: boolean; bootstrapBundle?: { apiToken: string; remoteWebUrl: string } };
    expect(decJson.bootstrapBundle?.apiToken).toBe(token);
    expect(decJson.bootstrapBundle?.remoteWebUrl).toBe("https://remote.example.test/desktop");

    const stRes = await fetch(`${gatewayBase}/remote/mobile/pair/status?requestId=${reqId}`);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as {
      ok: boolean;
      status: string;
      bootstrapBundle?: { hostName: string; lanUrl: string; apiToken: string; remoteWebUrl: string; precomputedPairCode: string };
    };
    expect(stJson.status).toBe("approved");
    expect(stJson.bootstrapBundle).toMatchObject({
      hostName: passJson.hostName,
      lanUrl: passJson.lanUrl,
      apiToken: token,
      remoteWebUrl: "https://remote.example.test/desktop",
    });

    // 4. Direct /mobile/bootstrap-bundle over gateway succeeds with Bearer token
    const bundleRes = await fetch(`${gatewayBase}/mobile/bootstrap-bundle`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()) as {
      ok: boolean;
      bootstrapBundle: { apiToken: string; remoteWebUrl: string; precomputedPairCode: string };
    };
    expect(bundleJson.ok).toBe(true);
    expect(bundleJson.bootstrapBundle.apiToken).toBe(token);
    expect(bundleJson.bootstrapBundle.remoteWebUrl).toBe("https://remote.example.test/desktop");
    expect(bundleJson.bootstrapBundle.precomputedPairCode).toMatch(/^\d{6}$/);
  });
});
