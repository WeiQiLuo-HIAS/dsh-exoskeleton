import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createExocortex } from "../cortex/store.mjs";
import { detectDirectProvider, maskApiKey, mountAiDiscoveryRoutes } from "./ai-discovery-routes.mjs";
import { renderCornerDecisionHtml, renderPeekHtml } from "./peek-ui.mjs";
import { createHttpWebServerAdapter, startExoskeletonDaemon } from "./server.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u231A-\u231B\u23E9-\u23FA\u25AA-\u25FE\u2934-\u2935\u2B05-\u2B55]/u;
const FORBIDDEN_JARGON = ["活画布", "小耳标", "拍板卡", "快照", "标过时", "单真值", "宿主壳", "AI 钥匙"];

const tempDirs: string[] = [];
const liveServers: http.Server[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTestHttpServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
  const server = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  liveServers.push(server);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  webServer.setAddress("127.0.0.1", port);
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

function assertValidScriptsAndCleanCopy(html: string) {
  expect(html.match(EMOJI_RE)).toBeNull();
  expect(html).not.toMatch(/<(script|link)[^>]+https?:\/\//i);
  for (const term of FORBIDDEN_JARGON) {
    expect(html).not.toContain(term);
  }
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(scripts.length).toBeGreaterThanOrEqual(2);
  for (const code of scripts) {
    expect(() => new Function(code)).not.toThrow();
  }
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (liveServers.length > 0) {
    const s = liveServers.pop();
    if (!s) continue;
    await new Promise<void>((resolveClose) => {
      try {
        if (typeof s.closeAllConnections === "function") s.closeAllConnections();
        s.close(() => resolveClose());
      } catch {
        resolveClose();
      }
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch { /* ignore transient Windows file lock */ }
  }
});

describe("Desktop Stage-1 core routes: AI discovery, backup connect/disconnect, direct brain, and peek/corner UIs", () => {
  it("discover-ais only returns actually installed AI apps and never leaks secrets or unrelated fields", async () => {
    const root = makeTempDir("exo-disc-");
    const fakeHome = join(root, "home");
    const fakeAppData = join(root, "appdata");
    const exoHome = join(root, "exo");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(fakeAppData, { recursive: true });

    const webServer = createHttpWebServerAdapter();
    const api = mountAiDiscoveryRoutes(webServer, { exoHome, homeDir: fakeHome, appDataDir: fakeAppData });
    const { origin } = await startTestHttpServer(webServer);

    try {
      // 1. Empty isolated machine detects zero apps
      const emptyRes = await fetch(`${origin}/api/exoskeleton/desktop/discover-ais`);
      expect(emptyRes.status).toBe(200);
      const emptyBody = (await emptyRes.json()) as { ok: boolean; detected: unknown[]; detectedCount: number; connectedCount: number };
      expect(emptyBody).toEqual({ ok: true, detected: [], detectedCount: 0, connectedCount: 0 });

      // 2. Populate Cursor, Claude Desktop, Gemini CLI, Antigravity, DSH (omit Claude Code)
      const secretValue = "sk-super-secret-user-key-99999";
      mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
      writeFileSync(
        join(fakeHome, ".cursor", "mcp.json"),
        JSON.stringify({ mcpServers: { privateTool: { command: "node", env: { API_KEY: secretValue } } }, personalNote: "do-not-leak" }, null, 2),
        "utf8",
      );
      mkdirSync(join(fakeAppData, "Claude"), { recursive: true });
      writeFileSync(join(fakeAppData, "Claude", "claude_desktop_config.json"), JSON.stringify({ mcpServers: { exoskeleton: { command: "node" } } }), "utf8");
      mkdirSync(join(fakeHome, ".gemini", "config", "plugins"), { recursive: true });
      writeFileSync(join(fakeHome, ".gemini", "settings.json"), JSON.stringify({ theme: "dark", token: secretValue }), "utf8");
      mkdirSync(join(fakeHome, ".dsh"), { recursive: true });

      const res = await fetch(`${origin}/api/exoskeleton/desktop/discover-ais`);
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain(secretValue);
      expect(rawText).not.toContain("do-not-leak");

      const body = JSON.parse(rawText) as {
        ok: boolean;
        detectedCount: number;
        connectedCount: number;
        detected: Array<{ id: string; name: string; connected: boolean; mode: string; configPath: string; canAutoConnect: boolean }>;
      };
      expect(body.ok).toBe(true);
      expect(body.detectedCount).toBe(5);
      expect(body.connectedCount).toBe(1);
      const ids = body.detected.map((x) => x.id);
      expect(ids).toEqual(expect.arrayContaining(["antigravity", "dsh", "cursor", "claude-desktop", "gemini-cli"]));
      expect(ids).not.toContain("claude-code");

      const byId = Object.fromEntries(body.detected.map((x) => [x.id, x]));
      expect(byId["claude-desktop"].connected).toBe(true);
      expect(byId.cursor.connected).toBe(false);
      expect(byId.cursor.canAutoConnect).toBe(true);
      expect(byId.dsh.canAutoConnect).toBe(false);
    } finally {
      api.dispose();
    }
  });

  it("connect-ai writes timestamped backups, merges mcpServers.exoskeleton without clobbering, syncs Antigravity plugin cleanly, and disconnect-ai restores", async () => {
    const root = makeTempDir("exo-conn-");
    const fakeHome = join(root, "home");
    const fakeAppData = join(root, "appdata");
    const exoHome = join(root, "exo");
    mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
    mkdirSync(join(fakeHome, ".gemini", "config", "plugins"), { recursive: true });
    mkdirSync(join(fakeAppData, "Claude"), { recursive: true });

    const cursorCfgPath = join(fakeHome, ".cursor", "mcp.json");
    const originalCursorRaw = `${JSON.stringify({
      theme: "dark",
      mcpServers: {
        existingTool: { command: "npx", args: ["-y", "demo-tool"], env: { KEEP: "1" } },
      },
    }, null, 2)}\n`;
    writeFileSync(cursorCfgPath, originalCursorRaw, "utf8");

    const claudeCfgPath = join(fakeAppData, "Claude", "claude_desktop_config.json");
    writeFileSync(claudeCfgPath, `${JSON.stringify({ language: "zh-CN" }, null, 2)}\n`, "utf8");

    const webServer = createHttpWebServerAdapter();
    const api = mountAiDiscoveryRoutes(webServer, { exoHome, homeDir: fakeHome, appDataDir: fakeAppData });
    const { origin } = await startTestHttpServer(webServer);

    try {
      // 1. Reject unsupported / disallowed IDs
      const badRes = await fetch(`${origin}/api/exoskeleton/desktop/connect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "unknown-ai" }),
      });
      expect(badRes.status).toBe(400);

      // 2. Connect Cursor: creates timestamped backup in same dir, records backup index, merges mcpServers.exoskeleton
      const connRes = await fetch(`${origin}/api/exoskeleton/desktop/connect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "cursor" }),
      });
      expect(connRes.status).toBe(200);
      const connBody = (await connRes.json()) as { ok: boolean; id: string; name: string; connected: boolean; backupPath: string; message: string };
      expect(connBody.ok).toBe(true);
      expect(connBody.id).toBe("cursor");
      expect(connBody.connected).toBe(true);
      expect(connBody.message).toContain("已连上 Cursor");
      expect(connBody.backupPath).toMatch(/mcp\.json\.exo-backup-.*\.json$/);
      expect(existsSync(connBody.backupPath)).toBe(true);
      expect(readFileSync(connBody.backupPath, "utf8")).toBe(originalCursorRaw);

      const backupsIndex = JSON.parse(readFileSync(join(exoHome, "desktop-ai-backups.json"), "utf8")) as Record<string, { backupPath: string }>;
      expect(backupsIndex.cursor.backupPath).toBe(connBody.backupPath);

      const mergedCursor = JSON.parse(readFileSync(cursorCfgPath, "utf8")) as {
        theme: string;
        mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
      };
      expect(mergedCursor.theme).toBe("dark");
      expect(mergedCursor.mcpServers.existingTool).toEqual({ command: "npx", args: ["-y", "demo-tool"], env: { KEEP: "1" } });
      expect(mergedCursor.mcpServers.exoskeleton.command).toBe(process.execPath);
      expect(mergedCursor.mcpServers.exoskeleton.args[0]).toMatch(/scripts[\\/]mcp-bridge\.mjs$/);

      // 3. Disconnect Cursor restores original file verbatim
      const disRes = await fetch(`${origin}/api/exoskeleton/desktop/disconnect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "cursor" }),
      });
      expect(disRes.status).toBe(200);
      const disBody = (await disRes.json()) as { ok: boolean; connected: boolean; restoredFromBackup: boolean };
      expect(disBody.ok).toBe(true);
      expect(disBody.connected).toBe(false);
      expect(disBody.restoredFromBackup).toBe(true);
      expect(readFileSync(cursorCfgPath, "utf8")).toBe(originalCursorRaw);

      // 4. Connect Claude Desktop -> user adds another MCP server -> disconnect removes only exoskeleton without deleting user's new server
      const connClaude = await fetch(`${origin}/api/exoskeleton/desktop/connect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "claude-desktop" }),
      });
      expect(connClaude.status).toBe(200);
      const editedClaude = JSON.parse(readFileSync(claudeCfgPath, "utf8")) as { language: string; mcpServers: Record<string, unknown> };
      editedClaude.mcpServers.userAddedAfter = { command: "python", args: ["app.py"] };
      writeFileSync(claudeCfgPath, `${JSON.stringify(editedClaude, null, 2)}\n`, "utf8");

      const disClaude = await fetch(`${origin}/api/exoskeleton/desktop/disconnect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "claude-desktop" }),
      });
      expect(disClaude.status).toBe(200);
      const afterClaude = JSON.parse(readFileSync(claudeCfgPath, "utf8")) as { language: string; mcpServers: Record<string, unknown> };
      expect(afterClaude.language).toBe("zh-CN");
      expect(afterClaude.mcpServers.exoskeleton).toBeUndefined();
      expect(afterClaude.mcpServers.userAddedAfter).toEqual({ command: "python", args: ["app.py"] });

      // 5. Connect Antigravity copies plugin excluding ui-src / node_modules / .shots, then disconnects cleanly
      const connAgy = await fetch(`${origin}/api/exoskeleton/desktop/connect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "antigravity" }),
      });
      expect(connAgy.status).toBe(200);
      const agyTarget = join(fakeHome, ".gemini", "config", "plugins", "exoskeleton-shell");
      expect(existsSync(join(agyTarget, "plugin.json"))).toBe(true);
      expect(existsSync(join(agyTarget, "ui", "app.html"))).toBe(true);
      expect(existsSync(join(agyTarget, "ui-src"))).toBe(false);
      expect(existsSync(join(agyTarget, "node_modules"))).toBe(false);
      expect(existsSync(join(agyTarget, ".shots"))).toBe(false);

      const disAgy = await fetch(`${origin}/api/exoskeleton/desktop/disconnect-ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "antigravity" }),
      });
      expect(disAgy.status).toBe(200);
      expect(existsSync(agyTarget)).toBe(false);
    } finally {
      api.dispose();
    }
  });

  it("direct-brain detects providers, never echoes plaintext API keys, and direct-chat saves user habits to cortex & assembles memory card", async () => {
    expect(detectDirectProvider({ apiKey: "sk-ant-api03-1234567890" }).provider).toBe("anthropic");
    expect(detectDirectProvider({ apiKey: "AIzaSyDemoKey123456789" }).provider).toBe("gemini");
    const fakeDsKey = ["sk", "0123456789abcdef0123456789abcdef"].join("-");
    expect(detectDirectProvider({ apiKey: fakeDsKey }).provider).toBe("deepseek");
    expect(detectDirectProvider({ apiKey: "abcdef0123456789abcdef01.XyZ1234567" }).provider).toBe("zhipu");
    expect(detectDirectProvider({ apiKey: "sk-test-kimi", baseUrl: "https://api.moonshot.cn/v1" }).provider).toBe("moonshot");
    expect(detectDirectProvider({ apiKey: "sk-test-qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" }).provider).toBe("qwen");
    expect(maskApiKey(fakeDsKey)).toBe("sk-0****cdef");

    const root = makeTempDir("exo-brain-");
    const exoHome = join(root, "exo");
    const cortex = createExocortex({ homeDir: exoHome });
    const webServer = createHttpWebServerAdapter();
    const surface = mountSurfaceRoutes(webServer, { exoHome });

    const seenCalls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch = async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
      seenCalls.push({ url, headers: init?.headers || {} });
      if (url.includes(":generateContent")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: "你好，这是 Gemini 回复。" }] } }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: '好的，以后我都会先说结论。\n<remember title="汇报习惯">平时汇报先说结论与下一步，少说套话</remember>',
            },
          }],
        }),
      };
    };

    const api = mountAiDiscoveryRoutes(webServer, {
      exoHome,
      homeDir: join(root, "home"),
      cortex,
      surface,
      fetchFn: mockFetch,
    });
    const { origin } = await startTestHttpServer(webServer);

    try {
      // 1. Initially unconfigured
      const initRes = await fetch(`${origin}/api/exoskeleton/desktop/direct-brain`);
      const initBody = (await initRes.json()) as { ok: boolean; configured: boolean; maskedKey: string };
      expect(initBody.ok).toBe(true);
      expect(initBody.configured).toBe(false);
      expect(initBody.maskedKey).toBe("");

      // 2. Save DeepSeek key -> never returns plaintext key on POST or GET
      const dsKey = ["sk", "0123456789abcdef0123456789abcdef"].join("-");
      const saveRes = await fetch(`${origin}/api/exoskeleton/desktop/direct-brain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiKey: dsKey }),
      });
      expect(saveRes.status).toBe(200);
      const saveRaw = await saveRes.text();
      expect(saveRaw).not.toContain(dsKey);
      const saveBody = JSON.parse(saveRaw) as { configured: boolean; provider: string; maskedKey: string };
      expect(saveBody.configured).toBe(true);
      expect(saveBody.provider).toBe("deepseek");
      expect(saveBody.maskedKey).toBe("sk-0****cdef");

      const getRes = await fetch(`${origin}/api/exoskeleton/desktop/direct-brain`);
      const getRaw = await getRes.text();
      expect(getRaw).not.toContain(dsKey);
      expect(JSON.parse(getRaw).configured).toBe(true);

      // 3. Direct chat strips <remember>, writes cortex memory, and triggers surface.assemble(["memory"])
      const chatRes = await fetch(`${origin}/api/exoskeleton/desktop/direct-chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "记住我的习惯：以后汇报先说结论" }),
      });
      expect(chatRes.status).toBe(200);
      const chatBody = (await chatRes.json()) as {
        ok: boolean;
        reply: string;
        savedMemory: { path: string; title: string; content: string } | null;
        memoryAssembled: boolean;
      };
      expect(chatBody.ok).toBe(true);
      expect(chatBody.reply).toContain("以后我都会先说结论");
      expect(chatBody.reply).not.toContain("<remember");
      expect(chatBody.memoryAssembled).toBe(true);
      expect(chatBody.savedMemory?.title).toBe("汇报习惯");
      expect(existsSync(join(exoHome, "cortex", "domains", "personal-habits.md"))).toBe(true);
      expect(readFileSync(join(exoHome, "cortex", "domains", "personal-habits.md"), "utf8")).toContain("平时汇报先说结论与下一步");
      expect(surface.getState().assembled.some((m: { id: string }) => m.id === "memory")).toBe(true);

      // 4. Switch to Gemini key and test Gemini chat protocol
      const geminiKey = ["AIza", "SyIsolatedTestKey1234567890"].join("");
      const gSave = await fetch(`${origin}/api/exoskeleton/desktop/direct-brain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiKey: geminiKey }),
      });
      expect(gSave.status).toBe(200);
      const gChat = await fetch(`${origin}/api/exoskeleton/desktop/direct-chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "你好" }),
      });
      expect(gChat.status).toBe(200);
      const gChatBody = (await gChat.json()) as { ok: boolean; provider: string; reply: string };
      expect(gChatBody.provider).toBe("gemini");
      expect(gChatBody.reply).toBe("你好，这是 Gemini 回复。");
      expect(seenCalls.at(-1)?.url).toContain(":generateContent");
      expect(seenCalls.at(-1)?.headers["x-goog-api-key"]).toBe(geminiKey);

      // 5. Clear direct-brain config
      const clearRes = await fetch(`${origin}/api/exoskeleton/desktop/direct-brain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      expect(clearRes.status).toBe(200);
      expect((await clearRes.json()).configured).toBe(false);
    } finally {
      api.dispose();
      surface.dispose();
      cortex.close();
    }
  });

  it("serves GET /peek and GET /corner-decision with HTTP 200, loopback access guard, zero jargon, zero colored emoji, and valid scripts", async () => {
    const peekHtml = renderPeekHtml({ apiPrefix: "/api/workbench-v2" });
    const cornerHtml = renderCornerDecisionHtml({ apiPrefix: "/api/workbench-v2" });
    assertValidScriptsAndCleanCopy(peekHtml);
    assertValidScriptsAndCleanCopy(cornerHtml);

    expect(peekHtml).toContain("桌面外骨骼");
    expect(peekHtml).toContain("打开完整窗口");
    expect(peekHtml).toContain("停下");
    expect(peekHtml).toContain("记住一条习惯");
    expect(peekHtml).toContain("连手机");
    expect(peekHtml).toContain("workflow-loop");
    expect(peekHtml).toContain("/api/exoskeleton/desktop/direct-chat");
    expect(peekHtml).toContain("/api/exoskeleton/safety/stop");

    expect(cornerHtml).toContain("/api/exoskeleton/mobile/approve");
    expect(cornerHtml).toContain("dismissCornerDecision");
    expect(cornerHtml).toContain("pendingApprovals");

    // Verify standalone cockpit includes desktop shell & plain-language onboarding
    const mainHtml = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2", port: 49152 });
    expect(mainHtml).toContain("is-desktop-app");
    expect(mainHtml).toContain('id="desktopWinControls"');
    expect(mainHtml).toContain("/api/exoskeleton/desktop/discover-ais");
    expect(mainHtml).toContain("/api/exoskeleton/desktop/connect-ai");
    expect(mainHtml).toContain("/api/exoskeleton/desktop/direct-brain");
    expect(mainHtml).toContain("好，直接连上");
    expect(mainHtml).toContain("粘贴接入密码（API Key）");
    expect(mainHtml).toContain("带我 30 秒领一个");
    expect(mainHtml).toContain("先免费逛逛");
    expect(mainHtml).toContain("每次换 AI 都要重新交代我的习惯");
    expect(mainHtml).toContain("我有件要反复微调的活，比如调音场");
    expect(mainHtml).toContain("我想拿手机随时看着电脑干活");
    expect(mainHtml).toContain("帮我整理眼前乱七八糟的文件或网页");

    // Live isolated daemon route mounting + loopback security check
    const tmpRoot = makeTempDir("exo-daemon-desktop-");
    const daemonHome = join(tmpRoot, "exo-home");
    const daemonWs = join(tmpRoot, "ws");
    const fakeUserHome = join(tmpRoot, "user-home");
    mkdirSync(daemonHome, { recursive: true });
    mkdirSync(daemonWs, { recursive: true });
    mkdirSync(fakeUserHome, { recursive: true });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: daemonHome,
      workspaceDir: daemonWs,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
      aiDiscoveryOpts: { homeDir: fakeUserHome, appDataDir: join(tmpRoot, "appdata") },
    });
    liveDaemons.push(daemon);

    const peekRes = await fetch(`${daemon.origin}/peek`);
    expect(peekRes.status).toBe(200);
    expect(peekRes.headers.get("content-type")).toContain("text/html");
    const livePeekHtml = await peekRes.text();
    assertValidScriptsAndCleanCopy(livePeekHtml);

    const cornerRes = await fetch(`${daemon.origin}/corner-decision`);
    expect(cornerRes.status).toBe(200);
    expect(cornerRes.headers.get("content-type")).toContain("text/html");
    const liveCornerHtml = await cornerRes.text();
    assertValidScriptsAndCleanCopy(liveCornerHtml);

    const discRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`);
    expect(discRes.status).toBe(200);
    expect((await discRes.json()).detectedCount).toBe(0);

    // Cross-origin & spoofed proxy headers must be blocked by loopback / E2EE security gates
    for (const path of ["/peek", "/corner-decision", "/api/exoskeleton/desktop/discover-ais"]) {
      const badOrigin = await fetch(`${daemon.origin}${path}`, { headers: { origin: "http://evil.example" } });
      expect(badOrigin.status).toBe(403);
      const proxied = await fetch(`${daemon.origin}${path}`, { headers: { "x-forwarded-for": "1.2.3.4" } });
      expect([403, 426]).toContain(proxied.status);
    }
  }, 20_000);

  it("builtin offline kits routes serve bundled guides, run zero-network slop checks, and install workflow templates in isolation", async () => {
    // Also verify unified UI HTML compiles cleanly and wires the offline kits reader & slop checker
    const uiHtml = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2", port: 49152 });
    expect(uiHtml.match(EMOJI_RE)).toBeNull();
    expect(uiHtml).not.toMatch(/<(script|link)[^>]+https?:\/\//i);
    const scripts = [...uiHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const code of scripts) {
      expect(() => new Function(code)).not.toThrow();
    }
    expect(uiHtml).toContain("离线教具（含论文去 AI 味教程）");
    expect(uiHtml).toContain("免联网看内置教具（含论文去 AI 味教程）");
    expect(uiHtml).toContain('id="kitsModal"');
    expect(uiHtml).toContain("把这份教具发给 AI");
    expect(uiHtml).toContain("导入循环流程");
    expect(uiHtml).toContain("立即离线体检");
    expect(uiHtml).toContain("/api/exoskeleton/desktop/kits/check-slop");

    const tmpRoot = makeTempDir("exo-builtin-kits-");
    const daemonHome = join(tmpRoot, "exo-home");
    const daemonWs = join(tmpRoot, "ws");
    const fakeUserHome = join(tmpRoot, "user-home");
    mkdirSync(daemonHome, { recursive: true });
    mkdirSync(daemonWs, { recursive: true });
    mkdirSync(fakeUserHome, { recursive: true });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: daemonHome,
      workspaceDir: daemonWs,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
      aiDiscoveryOpts: { homeDir: fakeUserHome, appDataDir: join(tmpRoot, "appdata") },
    });
    liveDaemons.push(daemon);

    // 1. GET /api/exoskeleton/desktop/kits returns academic-writing-kit (5 docs, slop checker + workflow) and acoustic-tuning-kit
    const kitsRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/kits`);
    expect(kitsRes.status).toBe(200);
    const kitsBody = (await kitsRes.json()) as {
      ok: boolean;
      count: number;
      kits: Array<{ id: string; title: string; hasSlopChecker: boolean; hasWorkflow: boolean; docs: Array<{ id: string; title: string }> }>;
    };
    expect(kitsBody.ok).toBe(true);
    expect(kitsBody.count).toBeGreaterThanOrEqual(2);
    const academicKit = kitsBody.kits.find((k) => k.id === "academic-writing-kit");
    const acousticKit = kitsBody.kits.find((k) => k.id === "acoustic-tuning-kit");
    expect(academicKit).toBeDefined();
    expect(academicKit?.docs.length).toBe(5);
    expect(academicKit?.hasSlopChecker).toBe(true);
    expect(academicKit?.hasWorkflow).toBe(true);
    expect(acousticKit).toBeDefined();
    expect(acousticKit?.hasWorkflow).toBe(true);

    // 2. GET /api/exoskeleton/desktop/kits/doc?kit=academic-writing-kit&doc=prose returns full offline guide content
    const docRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/kits/doc?kit=academic-writing-kit&doc=prose`);
    expect(docRes.status).toBe(200);
    const docBody = (await docRes.json()) as { ok: boolean; kitId: string; docId: string; content: string; aiPrompt: string };
    expect(docBody.ok).toBe(true);
    expect(docBody.kitId).toBe("academic-writing-kit");
    expect(docBody.docId).toBe("prose");
    expect(docBody.content.length).toBeGreaterThan(200);
    expect(docBody.aiPrompt).toContain("去 AI 味");

    // 3. POST /api/exoskeleton/desktop/kits/check-slop detects slop words & translationese offline
    const slopRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/kits/check-slop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: "值得注意的是，本研究全面赋能闭环体系，展现出里程碑式的突破。",
        genre: "prose",
      }),
    });
    expect(slopRes.status).toBe(200);
    const slopBody = (await slopRes.json()) as {
      ok: boolean;
      genre: string;
      summary: string;
      result: { metrics: { issueCount: number; totalChars: number } };
    };
    expect(slopBody.ok).toBe(true);
    expect(slopBody.genre).toBe("prose");
    expect(slopBody.result.metrics.issueCount).toBeGreaterThan(0);
    expect(slopBody.result.metrics.totalChars).toBeGreaterThan(20);
    expect(slopBody.summary).toContain("高频套话");
    expect(slopBody.summary).toContain("赋能");
    expect(slopBody.summary).toContain("翻译腔连接词");
    expect(slopBody.summary).toContain("值得注意的是");
    expect(slopBody.summary).not.toContain("undefined");

    // 4. POST /api/exoskeleton/desktop/kits/install-workflow registers academic-polishing-loop inside isolated exoHome
    const installRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/kits/install-workflow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kitId: "academic-writing-kit" }),
    });
    expect(installRes.status).toBe(200);
    const installBody = (await installRes.json()) as { ok: boolean; kitId: string; workflowId: string; message: string };
    expect(installBody.ok).toBe(true);
    expect(installBody.kitId).toBe("academic-writing-kit");
    expect(installBody.workflowId).toBe("academic-polishing-loop");
    const savedDefPath = join(daemonHome, "cortex", "workflows", "academic-polishing-loop.json");
    expect(existsSync(savedDefPath)).toBe(true);
    const savedDef = JSON.parse(readFileSync(savedDefPath, "utf8")) as { id: string; steps: unknown[] };
    expect(savedDef.id).toBe("academic-polishing-loop");
    expect(Array.isArray(savedDef.steps) && savedDef.steps.length).toBeGreaterThan(0);
  }, 20_000);
});
