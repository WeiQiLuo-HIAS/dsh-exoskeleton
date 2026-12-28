import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_MATURITY_MANIFEST,
  DEFAULT_EXTENSION_KIT_DOC,
  detectCompatibleEcosystems,
  mountExtensionSlotRoutes,
  resolveSafeMicroHtmlPath,
} from "./extension-slots.mjs";
import { listenIsolatedHttp } from "./isolated-http.mjs";

const REPO_ROOT = resolve(process.cwd());
const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createTestServer() {
  const exactRoutes = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void>();
  const prefixRoutes: Array<{ path: string; handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void }> = [];
  const webServer = {
    register(spec: { kind: string; path: string; handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void }) {
      if (spec.kind === "prefix") {
        const entry = { path: spec.path, handler: spec.handler };
        prefixRoutes.push(entry);
        return () => {
          const idx = prefixRoutes.indexOf(entry);
          if (idx >= 0) prefixRoutes.splice(idx, 1);
        };
      }
      exactRoutes.set(spec.path, spec.handler);
      return () => { exactRoutes.delete(spec.path); };
    },
  };
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const handler = exactRoutes.get(pathname) || prefixRoutes.find((r) => pathname.startsWith(r.path))?.handler;
    if (!handler) {
      res.statusCode = 404;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "not found" }));
      return;
    }
    await handler(req, res);
  });

  const readJsonBody = (req: http.IncomingMessage) =>
    new Promise<Record<string, unknown>>((resolveBody, rejectBody) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        if (!raw.trim()) { resolveBody({}); return; }
        try { resolveBody(JSON.parse(raw)); } catch (err) { rejectBody(err); }
      });
      req.on("error", rejectBody);
    });

  const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(JSON.stringify(body));
  };

  return { server, webServer, readJsonBody, sendJson };
}

async function startMountedRoutes(opts: {
  exoHome?: string;
  pluginsDir?: string;
  allowedWorkspaces?: string[];
} = {}) {
  const exoHome = opts.exoHome || makeTemp("exo-ext-home-");
  const pluginsDir = opts.pluginsDir || makeTemp("exo-plugins-empty-");
  const { server, webServer, readJsonBody, sendJson } = createTestServer();
  await listenIsolatedHttp(server, "127.0.0.1");
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const origin = `http://127.0.0.1:${port}`;
  const events: Array<{ type: string; payload: unknown }> = [];

  const slots = mountExtensionSlotRoutes(webServer, {
    exoHome,
    pluginsDir,
    allowedWorkspaces: opts.allowedWorkspaces || [],
    getOrigin: () => origin,
    emitEvent: (type: string, payload: unknown) => { events.push({ type, payload }); },
    readJsonBody,
    sendJson,
  });

  cleanups.push(async () => {
    slots.dispose();
    await new Promise<void>((done) => {
      try {
        server.closeAllConnections?.();
        server.close(() => done());
      } catch { done(); }
    });
  });

  return { exoHome, pluginsDir, origin, slots, events };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
});

describe("Open Extension Parity & View Slot Registry (daemon/extension-slots.mjs)", () => {
  it("stays 100% backward compatible with legacy register/list/unregister and validates 3-tier slotTypes & workspace binding", async () => {
    const wsA = makeTemp("exo-ws-a-");
    const wsB = makeTemp("exo-ws-b-");
    const { origin, slots } = await startMountedRoutes();

    // Legacy slot registration without new optional metadata
    const legacyRes = slots.registerExtension({
      id: "legacy-preview",
      name: "传统 3D 预览",
      slot: "view",
      replaces: "preview",
      url: "http://127.0.0.1:4190/",
      persist: true,
    });
    expect(legacyRes.ok).toBe(true);
    expect(legacyRes.extension?.slot).toBe("view");
    expect(legacyRes.extension?.slotTypes).toEqual(["stage_tab"]);
    expect(legacyRes.extension?.hostKind).toBe("local_web");
    expect(legacyRes.extension?.replacesDefaultView).toBe("preview");
    expect(legacyRes.extension?.kitDoc).toBe(DEFAULT_EXTENSION_KIT_DOC);

    // 3-tier equal-rights slotTypes combination + workspace binding + whenToUse
    const postRes = await fetch(`${origin}/api/exoskeleton/extensions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "geek-pm-suite",
        name: "极客项目管理全能套件",
        slotTypes: ["stage_tab", "side_widget", "ai_tool"],
        hostKind: "local_web",
        url: "http://127.0.0.1:4100/board",
        endpoint: "http://localhost:4100/rpc",
        boundWorkspaces: [wsA],
        replacesDefaultView: "progress",
        whenToUse: "当用户排查项目里程碑、任务燃尽图或分配硬件调试任务时调用。",
      }),
    });
    expect(postRes.status).toBe(200);
    const postData = (await postRes.json()) as any;
    expect(postData.ok).toBe(true);
    expect(postData.extension.slotTypes).toEqual(["stage_tab", "side_widget", "ai_tool"]);
    expect(postData.extension.boundWorkspaces).toEqual([resolve(wsA)]);
    expect(postData.extension.whenToUse).toContain("任务燃尽图");
    expect(postData.extension.kitDoc).toBe("shells/EXTENSION_KIT.md");

    // Validation rejections for invalid slotTypes / hostKind / replacesDefaultView
    expect(slots.registerExtension({ id: "bad-slot-empty", slotTypes: [], url: "http://127.0.0.1:4100/" }).ok).toBe(false);
    expect(slots.registerExtension({ id: "bad-slot-val", slotTypes: ["stage_tab", "magic_slot"], url: "http://127.0.0.1:4100/" }).ok).toBe(false);
    expect(slots.registerExtension({ id: "bad-host-kind", hostKind: "remote_cdn", url: "http://127.0.0.1:4100/" }).ok).toBe(false);
    expect(slots.registerExtension({ id: "bad-replace", replacesDefaultView: "settings", url: "http://127.0.0.1:4100/" }).ok).toBe(false);

    // Workspace-scoped filtering: wsA sees global legacy-preview + bound geek-pm-suite; wsB only sees global
    // Default compact list omits verbose builtinCapabilities array and exposes builtinSummary instead
    const listA = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsA)}`)).json() as any;
    expect(listA.ok).toBe(true);
    expect(listA.extensions.map((e: any) => e.id)).toEqual(["geek-pm-suite", "legacy-preview"]);
    expect(listA.builtinCapabilities).toBeUndefined();
    expect(listA.builtinSummary?.total).toBe(BUILTIN_MATURITY_MANIFEST.length);
    expect(BUILTIN_MATURITY_MANIFEST.some((b) => b.id === "watchdog.stall_guard")).toBe(false);

    const listAFull = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsA)}&includeBuiltin=1`)).json() as any;
    expect(listAFull.builtinCapabilities.length).toBe(BUILTIN_MATURITY_MANIFEST.length);

    const listB = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsB)}`)).json() as any;
    expect(listB.extensions.map((e: any) => e.id)).toEqual(["legacy-preview"]);

    // Filter by slotType=ai_tool
    const listTools = await (await fetch(`${origin}/api/exoskeleton/extensions?slotType=ai_tool`)).json() as any;
    expect(listTools.extensions.map((e: any) => e.id)).toEqual(["geek-pm-suite"]);

    // Legacy unregister still works
    const unregRes = await fetch(`${origin}/api/exoskeleton/extensions/unregister`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy-preview" }),
    });
    const unregData = (await unregRes.json()) as any;
    expect(unregData.ok).toBe(true);
    expect(unregData.removed).toBe(true);
  });

  it("blocks SSRF attempts on local_web URLs, RPC endpoints, and mcp_app entryUrls while permitting loopback", async () => {
    const { slots } = await startMountedRoutes();

    const blockedUrls = [
      "https://example.com/evil",
      "http://169.254.169.254/latest/meta-data/",
      "http://192.168.1.10:4100/",
      "http://10.0.0.5:4100/",
      "http://0.0.0.0:4100/",
      "http://127.0.0.1@evil.com:4100/",
      "http://user:pass@127.0.0.1:4100/",
      "http://localhost.evil.com:4100/",
      "http://127.0.0.1.nip.io:4100/",
      "http://127.1:4100/",
      "http://2130706433:4100/",
      "http://0x7f000001:4100/",
      "file:///C:/Windows/win.ini",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
    ];

    for (const [idx, badUrl] of blockedUrls.entries()) {
      const rWeb = slots.registerExtension({
        id: `ssrf-web-${idx}`,
        hostKind: "local_web",
        slotTypes: ["stage_tab"],
        url: badUrl,
      });
      expect(rWeb.ok, `Expected SSRF URL to be blocked: ${badUrl}`).toBe(false);

      const rTool = slots.registerExtension({
        id: `ssrf-tool-${idx}`,
        hostKind: "local_web",
        slotTypes: ["ai_tool"],
        endpoint: badUrl,
      });
      expect(rTool.ok, `Expected SSRF endpoint to be blocked: ${badUrl}`).toBe(false);
    }

    // Valid loopback addresses succeed
    expect(slots.registerExtension({ id: "ok-ipv4", hostKind: "local_web", slotTypes: ["stage_tab"], url: "http://127.0.0.1:4100/" }).ok).toBe(true);
    expect(slots.registerExtension({ id: "ok-localhost", hostKind: "local_web", slotTypes: ["side_widget"], url: "http://localhost:4101/card" }).ok).toBe(true);
    expect(slots.registerExtension({ id: "ok-ipv6", hostKind: "local_web", slotTypes: ["stage_tab"], url: "http://[::1]:4102/" }).ok).toBe(true);
  });

  it("blocks path traversal and out-of-bounds paths for micro_html extensions at both registration and view time", async () => {
    const exoHome = makeTemp("exo-traversal-home-");
    const extDir = join(exoHome, "extensions");
    mkdirSync(extDir, { recursive: true });
    const allowedWs = makeTemp("exo-allowed-ws-");
    const outsideDir = makeTemp("exo-outside-dir-");
    const outsideHtml = join(outsideDir, "secret.html");
    writeFileSync(outsideHtml, "<h1>TOP SECRET</h1>", "utf8");
    writeFileSync(join(exoHome, "runtime.html"), "<h1>RUNTIME</h1>", "utf8");
    const insideWsHtml = join(allowedWs, "widgets", "panel.html");
    mkdirSync(join(allowedWs, "widgets"), { recursive: true });
    writeFileSync(insideWsHtml, "<html><head></head><body>OK WS</body></html>", "utf8");

    const { origin, slots } = await startMountedRoutes({ exoHome, allowedWorkspaces: [allowedWs] });

    // Relative traversals & non-html files rejected
    const badPaths = [
      "../runtime.html",
      "..\\runtime.html",
      "../../etc/passwd.html",
      "subdir/../../runtime.html",
      outsideHtml,
      join(extDir, "evil.js"),
      "file:///C:/Windows/win.ini.html",
      "bad\0name.html",
    ];
    for (const [idx, p] of badPaths.entries()) {
      const r = slots.registerExtension({
        id: `bad-micro-${idx}`,
        hostKind: "micro_html",
        slotTypes: ["side_widget"],
        htmlPath: p,
      });
      expect(r.ok, `Expected unsafe micro_html path to be blocked: ${p}`).toBe(false);
    }

    // Security regression: untrusted boundWorkspaces MUST NOT widen allowedRoots to read arbitrary HTML
    const spoofedBoundReg = slots.registerExtension({
      id: "spoofed-bound-read",
      hostKind: "micro_html",
      slotTypes: ["stage_tab"],
      boundWorkspaces: [outsideDir],
      htmlPath: outsideHtml,
    });
    expect(spoofedBoundReg.ok).toBe(false);

    // Even a manually dropped disk manifest pointing boundWorkspaces at outsideDir cannot be loaded or viewed
    writeFileSync(
      join(extDir, "disk-spoofed.json"),
      JSON.stringify({
        id: "disk-spoofed",
        name: "Disk Spoofed",
        hostKind: "micro_html",
        slotTypes: ["stage_tab"],
        boundWorkspaces: [outsideDir],
        htmlPath: outsideHtml,
      }),
      "utf8",
    );
    const diskSpoofView = await fetch(`${origin}/api/exoskeleton/extensions/view?id=disk-spoofed`);
    expect([403, 404]).toContain(diskSpoofView.status);

    // Filesystem root or traversal segments in boundWorkspaces are rejected
    const rootDir = resolve("/");
    expect(
      slots.registerExtension({
        id: "bad-bound-root",
        hostKind: "local_web",
        slotTypes: ["stage_tab"],
        url: "http://127.0.0.1:4100/",
        boundWorkspaces: [rootDir],
      }).ok,
    ).toBe(false);
    expect(
      slots.registerExtension({
        id: "bad-bound-dotdot",
        hostKind: "local_web",
        slotTypes: ["stage_tab"],
        url: "http://127.0.0.1:4100/",
        boundWorkspaces: [`${allowedWs}/../escaped`],
      }).ok,
    ).toBe(false);

    // Valid micro_html inside mounted & bound workspace succeeds
    const okWsReg = slots.registerExtension({
      id: "ws-micro-ok",
      hostKind: "micro_html",
      slotTypes: ["stage_tab", "side_widget"],
      boundWorkspaces: [allowedWs],
      htmlPath: insideWsHtml,
    });
    expect(okWsReg.ok).toBe(true);

    // Passing untrusted outsideDir as query workspaceDir cannot access ws-micro-ok nor read outsideDir
    const forbiddenWsRes = await fetch(
      `${origin}/api/exoskeleton/extensions/view?id=ws-micro-ok&workspaceDir=${encodeURIComponent(outsideDir)}`,
    );
    expect(forbiddenWsRes.status).toBe(403);

    // Direct helper check confirms out-of-root path fails even if file exists
    const directCheck = resolveSafeMicroHtmlPath(outsideHtml, { extDir, allowedRoots: [allowedWs] });
    expect(directCheck.ok).toBe(false);
    expect(directCheck.status).toBe(403);
  });

  it("supports replacesDefaultView and one-click POST /api/exoskeleton/extensions/replace-view switch & restore to builtin", async () => {
    const exoHome = makeTemp("exo-replace-home-");
    const wsA = makeTemp("exo-rep-wsa-");
    const wsB = makeTemp("exo-rep-wsb-");
    const { origin, slots } = await startMountedRoutes({ exoHome });

    slots.registerExtension({
      id: "pro-progress-board",
      name: "专业进度板",
      slotTypes: ["stage_tab"],
      hostKind: "local_web",
      url: "http://127.0.0.1:4201/progress",
      replacesDefaultView: "progress",
      persist: true,
    });
    slots.registerExtension({
      id: "pro-blueprint-studio",
      name: "蓝图工作站",
      slotTypes: ["stage_tab"],
      hostKind: "local_web",
      url: "http://127.0.0.1:4202/blueprint",
      persist: true,
    });
    slots.registerExtension({
      id: "pure-cli-tool",
      name: "纯工具",
      slotTypes: ["ai_tool"],
      hostKind: "local_web",
      endpoint: "http://127.0.0.1:4203/rpc",
    });

    // Initially progress is replaced by pro-progress-board via its replacesDefaultView declaration
    const initList = await (await fetch(`${origin}/api/exoskeleton/extensions`)).json() as any;
    expect(initList.activeViewReplacements).toEqual({
      blueprint: null,
      preview: null,
      progress: "pro-progress-board",
    });

    // One-click restore progress back to builtin
    const restoreRes = await fetch(`${origin}/api/exoskeleton/extensions/replace-view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ view: "progress", restoreBuiltin: true }),
    });
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as any;
    expect(restoreBody.ok).toBe(true);
    expect(restoreBody.mode).toBe("builtin");
    expect(restoreBody.restoredBuiltin).toBe(true);
    expect(restoreBody.activeViewReplacements.progress).toBeNull();

    // Verify GET /extensions reflects builtin restoration
    const afterRestore = await (await fetch(`${origin}/api/exoskeleton/extensions`)).json() as any;
    expect(afterRestore.activeViewReplacements.progress).toBeNull();

    // Workspace-scoped replacement: only wsA replaces blueprint with pro-blueprint-studio; wsB stays builtin
    const wsReplaceRes = await fetch(`${origin}/api/exoskeleton/extensions/replace-view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ view: "blueprint", extensionId: "pro-blueprint-studio", workspaceDir: wsA }),
    });
    expect(wsReplaceRes.status).toBe(200);
    const listWsA = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsA)}`)).json() as any;
    const listWsB = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsB)}`)).json() as any;
    expect(listWsA.activeViewReplacements.blueprint).toBe("pro-blueprint-studio");
    expect(listWsB.activeViewReplacements.blueprint).toBeNull();

    // Pure ai_tool cannot replace a stage default view
    const badToolReplace = await fetch(`${origin}/api/exoskeleton/extensions/replace-view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ view: "preview", extensionId: "pure-cli-tool" }),
    });
    expect(badToolReplace.status).toBe(400);

    // Unregistering cleans up active view replacement cleanly
    slots.unregisterExtension({ id: "pro-blueprint-studio" });
    const listWsAAfterUnreg = await (await fetch(`${origin}/api/exoskeleton/extensions?workspaceDir=${encodeURIComponent(wsA)}`)).json() as any;
    expect(listWsAAfterUnreg.activeViewReplacements.blueprint).toBeNull();

    // Persisted replace-view state survives route restart on the same exoHome
    const setAgain = await fetch(`${origin}/api/exoskeleton/extensions/replace-view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ view: "progress", extensionId: "pro-progress-board" }),
    });
    expect(setAgain.status).toBe(200);

    const restarted = await startMountedRoutes({ exoHome });
    const afterRestart = await (await fetch(`${restarted.origin}/api/exoskeleton/extensions`)).json() as any;
    expect(afterRestart.activeViewReplacements.progress).toBe("pro-progress-board");
  });

  it("injects Exoskeleton CSS theme tokens, ExoskeletonBridge shim, and strict CSP on GET /api/exoskeleton/extensions/view for micro_html, and returns native_host metadata for local_web & mcp_app", async () => {
    const exoHome = makeTemp("exo-view-home-");
    const extDir = join(exoHome, "extensions");
    mkdirSync(extDir, { recursive: true });

    // Copy the real open-source single-file template into extDir
    const templatePath = join(REPO_ROOT, "shells", "examples", "extensions", "custom-space-widget-template.html");
    expect(existsSync(templatePath)).toBe(true);
    const templateRaw = readFileSync(templatePath, "utf8");
    writeFileSync(join(extDir, "custom-space-widget.html"), templateRaw, "utf8");

    const wsDir = makeTemp("exo-view-ws-");
    const { origin, slots } = await startMountedRoutes({ exoHome });

    // 1. Register micro_html extension
    expect(
      slots.registerExtension({
        id: "my-space-widget",
        name: "空间任务与遥测板",
        slotTypes: ["stage_tab", "side_widget"],
        hostKind: "micro_html",
        htmlPath: "custom-space-widget.html",
      }).ok,
    ).toBe(true);

    // Fetch with dark theme + side_widget slot + workspaceDir
    const htmlRes = await fetch(
      `${origin}/api/exoskeleton/extensions/view?id=my-space-widget&theme=dark&slot=side_widget&workspaceDir=${encodeURIComponent(wsDir)}`,
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(htmlRes.headers.get("x-exoskeleton-extension-host")).toBe("micro_html");
    const csp = htmlRes.headers.get("content-security-policy") || "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");

    const htmlBody = await htmlRes.text();
    // Injected theme CSS tokens (warm paper #F7F7F5, dark #141716, forest teal #1F6F5B, border & radius)
    expect(htmlBody).toContain('<style id="exo-injected-theme">');
    expect(htmlBody).toContain("#F7F7F5");
    expect(htmlBody).toContain("#141716");
    expect(htmlBody).toContain("#1F6F5B");
    expect(htmlBody).toContain("--exo-radius-md");
    expect(htmlBody).toContain("--exo-border");
    // Root theme & slot attributes synced
    expect(htmlBody).toContain('data-theme="dark"');
    expect(htmlBody).toContain('data-exo-slot="side_widget"');
    // Controlled ExoskeletonBridge shim injected
    expect(htmlBody).toContain('<script id="exo-injected-bridge">');
    expect(htmlBody).toContain("ExoskeletonBridge");
    expect(htmlBody).toContain("window.parent.postMessage");
    expect(htmlBody).toContain("exo:theme.sync");
    expect(htmlBody).toContain("exo:chat.send");
    expect(htmlBody).toContain("exo:mobile.push_file");

    // 2. Register local_web & verify native_host metadata
    expect(
      slots.registerExtension({
        id: "local-kanban",
        name: "本地看板",
        slotTypes: ["stage_tab"],
        hostKind: "local_web",
        url: "http://127.0.0.1:4100/kanban",
      }).ok,
    ).toBe(true);
    const webMetaRes = await fetch(
      `${origin}/api/exoskeleton/extensions/view?id=local-kanban&theme=light&slot=stage_tab&workspaceDir=${encodeURIComponent(wsDir)}`,
    );
    expect(webMetaRes.status).toBe(200);
    const webMeta = (await webMetaRes.json()) as any;
    expect(webMeta.ok).toBe(true);
    expect(webMeta.mode).toBe("native_host");
    expect(webMeta.hostKind).toBe("local_web");
    expect(webMeta.nativeParity).toBe(true);
    expect(webMeta.embedUrl).toContain("http://127.0.0.1:4100/kanban");
    expect(webMeta.embedUrl).toContain("theme=light");
    expect(webMeta.embedUrl).toContain("slot=stage_tab");
    expect(webMeta.embedUrl).toContain("workspaceDir=");

    // 3. Register mcp_app & verify native_host metadata
    expect(
      slots.registerExtension({
        id: "chemsmith-native-canvas",
        name: "ChemSmith 原生化学画板",
        slotTypes: ["stage_tab", "ai_tool"],
        hostKind: "mcp_app",
        mcpApp: { pluginId: "chemsmith", serverName: "chemsmith", resourceUri: "ui://chemsmith/canvas.html", nativeParity: true },
      }).ok,
    ).toBe(true);
    const mcpMetaRes = await fetch(`${origin}/api/exoskeleton/extensions/view?id=chemsmith-native-canvas&theme=dark`);
    expect(mcpMetaRes.status).toBe(200);
    const mcpMeta = (await mcpMetaRes.json()) as any;
    expect(mcpMeta.ok).toBe(true);
    expect(mcpMeta.mode).toBe("native_host");
    expect(mcpMeta.hostKind).toBe("mcp_app");
    expect(mcpMeta.nativeParity).toBe(true);
    expect(mcpMeta.mcpApp.pluginId).toBe("chemsmith");
    expect(mcpMeta.mcpApp.resourceUri).toBe("ui://chemsmith/canvas.html");

    // 4. Bare HTML fragment without <head> still gets wrapped & XSS-escaped for inline JSON config
    writeFileSync(join(extDir, "bare-fragment.html"), "<section id=\"frag\">hello</section>", "utf8");
    expect(
      slots.registerExtension({
        id: "bare-frag",
        hostKind: "micro_html",
        slotTypes: ["side_widget"],
        htmlPath: "bare-fragment.html",
      }).ok,
    ).toBe(true);
    const xssWs = join(wsDir, "dir-</script><script>alert(1)</script>");
    const fragRes = await fetch(
      `${origin}/api/exoskeleton/extensions/view?id=bare-frag&theme=light&slot=side_widget&workspaceDir=${encodeURIComponent(xssWs)}`,
    );
    expect(fragRes.status).toBe(200);
    const fragHtml = await fragRes.text();
    expect(fragHtml).toContain('<style id="exo-injected-theme">');
    expect(fragHtml).toContain('<script id="exo-injected-bridge">');
    expect(fragHtml).toContain('<section id="frag">hello</section>');
    expect(fragHtml).not.toContain("<script>alert(1)</script>");
    expect(fragHtml).toContain("\\u003cscript\\u003ealert(1)");
  });

  it("detects compatible local MCP App ecosystems (including ChemSmith) read-only without leaking secrets and returns mountPayload", async () => {
    const pluginsDir = makeTemp("exo-mock-plugins-");

    // 1. Installed ChemSmith plugin
    mkdirSync(join(pluginsDir, "chemsmith"), { recursive: true });
    writeFileSync(
      join(pluginsDir, "chemsmith", "plugin.json"),
      JSON.stringify({ name: "chemsmith", displayName: "ChemSmith Pro", version: "0.8.0", description: "化学画板" }),
      "utf8",
    );
    writeFileSync(
      join(pluginsDir, "chemsmith", "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          chemsmith: {
            command: "C:\\tools\\cs.exe",
            args: ["mcp"],
            env: { SECRET_API_KEY: "DO_NOT_LEAK_ME" },
          },
        },
      }),
      "utf8",
    );

    // 2. Another generic MCP App plugin
    mkdirSync(join(pluginsDir, "kicad-viewer"), { recursive: true });
    writeFileSync(
      join(pluginsDir, "kicad-viewer", "plugin.json"),
      JSON.stringify({ name: "kicad-viewer", displayName: "KiCad PCB 画板", version: "1.2.0", description: "原生 PCB 原理图查看" }),
      "utf8",
    );
    writeFileSync(
      join(pluginsDir, "kicad-viewer", "mcp_config.json"),
      JSON.stringify({ mcpServers: { kicad: { command: "node", args: ["server.mjs"], env: { TOKEN: "TOP_SECRET_TOKEN" } } } }),
      "utf8",
    );

    // 3. Non-MCP hook-only plugin (should not appear as MCP App ecosystem)
    mkdirSync(join(pluginsDir, "discipline-bell"), { recursive: true });
    writeFileSync(join(pluginsDir, "discipline-bell", "plugin.json"), JSON.stringify({ name: "discipline-bell" }), "utf8");

    // 4. Exoskeleton self plugin (must be ignored)
    mkdirSync(join(pluginsDir, "exoskeleton-shell"), { recursive: true });
    writeFileSync(join(pluginsDir, "exoskeleton-shell", "mcp_config.json"), JSON.stringify({ mcpServers: { bridge: { command: "node" } } }), "utf8");

    const detected = detectCompatibleEcosystems({ pluginsDir });
    expect(detected.map((d) => d.pluginId)).toEqual(["chemsmith", "kicad-viewer"]);

    const chem = detected.find((d) => d.pluginId === "chemsmith")!;
    expect(chem.name).toBe("ChemSmith 原生化学画板");
    expect(chem.hostKind).toBe("mcp_app");
    expect(chem.nativeParity).toBe(true);
    expect(chem.description).toBe("完整原样承载 ChemSmith 化学画板，外骨骼负责群聊、改前快照与一键推手机 PDF");
    expect(chem.version).toBe("0.8.0");
    expect(chem.mcpApp.resourceUri).toBe("ui://chemsmith/canvas.html");
    expect(chem.mountPayload.mcpApp.resourceUri).toBe("ui://chemsmith/canvas.html");
    expect(chem.mounted).toBe(false);
    expect(JSON.stringify(detected)).not.toContain("DO_NOT_LEAK_ME");
    expect(JSON.stringify(detected)).not.toContain("TOP_SECRET_TOKEN");

    // Reads real declared resourceUri from source repo / plugin manifest first when present
    const mockScratch = makeTemp("exo-mock-scratch-");
    mkdirSync(join(mockScratch, "chemsmith", "src", "chemsmith"), { recursive: true });
    writeFileSync(
      join(mockScratch, "chemsmith", "src", "chemsmith", "mcp_server.py"),
      '_CANVAS_APP_URI = "ui://chemsmith/canvas.html"\n',
      "utf8",
    );
    const declaredPluginsDir = makeTemp("exo-declared-plugins-");
    mkdirSync(join(declaredPluginsDir, "chemsmith"), { recursive: true });
    writeFileSync(
      join(declaredPluginsDir, "chemsmith", "plugin.json"),
      JSON.stringify({ name: "chemsmith", displayName: "ChemSmith Pro", version: "0.8.0" }),
      "utf8",
    );
    writeFileSync(
      join(declaredPluginsDir, "chemsmith", "mcp_config.json"),
      JSON.stringify({ mcpServers: { chemsmith: { command: "cs.exe", args: ["mcp"] } } }),
      "utf8",
    );
    mkdirSync(join(declaredPluginsDir, "custom-declared"), { recursive: true });
    writeFileSync(
      join(declaredPluginsDir, "custom-declared", "plugin.json"),
      JSON.stringify({
        name: "custom-declared",
        displayName: "自定义声明插件",
        version: "1.0.0",
        mcpApp: { resourceUri: "ui://custom-declared/panel.html" },
      }),
      "utf8",
    );
    writeFileSync(
      join(declaredPluginsDir, "custom-declared", "mcp_config.json"),
      JSON.stringify({ mcpServers: { custom: { command: "node", args: ["srv.mjs"] } } }),
      "utf8",
    );
    const detectedWithSource = detectCompatibleEcosystems({ pluginsDir: declaredPluginsDir, scratchDir: mockScratch });
    expect(detectedWithSource.find((d) => d.pluginId === "chemsmith")?.mcpApp.resourceUri).toBe("ui://chemsmith/canvas.html");
    expect(detectedWithSource.find((d) => d.pluginId === "custom-declared")?.mcpApp.resourceUri).toBe("ui://custom-declared/panel.html");

    // Exposed in GET /api/exoskeleton/extensions and one-click mountable via mountPayload
    const { origin } = await startMountedRoutes({ pluginsDir });
    const beforeMount = await (await fetch(`${origin}/api/exoskeleton/extensions`)).json() as any;
    expect(beforeMount.detectedEcosystems).toHaveLength(2);
    const chemBefore = beforeMount.detectedEcosystems.find((d: any) => d.pluginId === "chemsmith");
    expect(chemBefore.mounted).toBe(false);

    const mountRes = await fetch(`${origin}/api/exoskeleton/extensions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(chemBefore.mountPayload),
    });
    expect(mountRes.status).toBe(200);
    const afterMount = await (await fetch(`${origin}/api/exoskeleton/extensions`)).json() as any;
    const chemAfter = afterMount.detectedEcosystems.find((d: any) => d.pluginId === "chemsmith");
    expect(chemAfter.mounted).toBe(true);
  });

  it("ships EXTENSION_KIT.md and zero-CDN custom-space-widget-template.html aligned with Exoskeleton bridge & theme tokens", () => {
    const kitPath = join(REPO_ROOT, "shells", "EXTENSION_KIT.md");
    const tplPath = join(REPO_ROOT, "shells", "examples", "extensions", "custom-space-widget-template.html");
    expect(existsSync(kitPath)).toBe(true);
    expect(existsSync(tplPath)).toBe(true);

    const kit = readFileSync(kitPath, "utf8");
    expect(kit).toContain("stage_tab");
    expect(kit).toContain("side_widget");
    expect(kit).toContain("ai_tool");
    expect(kit).toContain("#F7F7F5");
    expect(kit).toContain("#141716");
    expect(kit).toContain("#1F6F5B");
    expect(kit).toContain("window.ExoskeletonBridge");
    expect(kit).toContain("/api/exoskeleton/extensions/replace-view");
    expect(kit).toContain("DELETE http://127.0.0.1:<PORT>/api/exoskeleton/extensions/");
    expect(kit).toContain("requestHostAction(action, payload)");
    expect(kit).not.toContain("127.0.0.1:12005");
    expect(kit).toContain("ChemSmith");

    const tpl = readFileSync(tplPath, "utf8");
    // Zero external CDN script/stylesheet links
    expect(tpl).not.toMatch(/<script[^>]+src=/i);
    expect(tpl).not.toMatch(/<link[^>]+href=["']https?:/i);
    expect(tpl).toContain("#F7F7F5");
    expect(tpl).toContain("#1F6F5B");
    expect(tpl).toContain("window.ExoskeletonBridge");
    expect(tpl).toContain("sendChatCard");
    expect(tpl).toContain("sendChatMessage");
    expect(tpl).toContain("pushFileToMobile");
    expect(tpl).toContain('data-mode="tasks"');
    expect(tpl).toContain('data-mode="telemetry"');
  });

  it("inserts injected theme/bridge after <meta charset> and supports symmetric DELETE /api/exoskeleton/extensions/:id", async () => {
    const exoHome = makeTemp("exo-del-charset-");
    const extDir = join(exoHome, "extensions");
    mkdirSync(extDir, { recursive: true });
    writeFileSync(
      join(extDir, "charset-demo.html"),
      '<!doctype html><html><head><meta charset="utf-8"><title>Demo</title></head><body>hi</body></html>',
      "utf8",
    );

    const { origin, slots } = await startMountedRoutes({ exoHome });
    expect(
      slots.registerExtension({
        id: "charset-demo",
        name: "Charset Demo",
        hostKind: "micro_html",
        slotTypes: ["stage_tab"],
        htmlPath: "charset-demo.html",
      }).ok,
    ).toBe(true);

    const viewRes = await fetch(`${origin}/api/exoskeleton/extensions/view?id=charset-demo&theme=light`);
    expect(viewRes.status).toBe(200);
    const html = await viewRes.text();
    const metaIdx = html.indexOf('<meta charset="utf-8">');
    const styleIdx = html.indexOf('<style id="exo-injected-theme">');
    expect(metaIdx).toBeGreaterThan(-1);
    expect(styleIdx).toBeGreaterThan(metaIdx);
    expect(metaIdx).toBeLessThan(1024);

    // Non-DELETE to /api/exoskeleton/extensions/:id returns 405
    const wrongMethod = await fetch(`${origin}/api/exoskeleton/extensions/charset-demo`, { method: "POST" });
    expect(wrongMethod.status).toBe(405);

    // Symmetric DELETE /api/exoskeleton/extensions/:id unregisters cleanly
    const delRes = await fetch(`${origin}/api/exoskeleton/extensions/charset-demo`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { ok: boolean; id: string; removed: boolean };
    expect(delData).toEqual({ ok: true, id: "charset-demo", removed: true });

    const afterList = (await (await fetch(`${origin}/api/exoskeleton/extensions`)).json()) as { extensions: Array<{ id: string }> };
    expect(afterList.extensions.some((e) => e.id === "charset-demo")).toBe(false);
  });
});
