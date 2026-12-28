import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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
      // 1. Empty isolated machine detects zero apps, still exposes zero-network localEndpoint
      const emptyRes = await fetch(`${origin}/api/exoskeleton/desktop/discover-ais`);
      expect(emptyRes.status).toBe(200);
      const emptyBody = (await emptyRes.json()) as {
        ok: boolean;
        detected: unknown[];
        detectedCount: number;
        installedCount: number;
        liveCount: number;
        dispatchableCount: number;
        connectedCount: number;
        localEndpoint: {
          origin: string;
          runtimeFilePath: string;
          adapterSpecUrl: string;
          mcpHttpUrl: string;
          pkgRoot: string;
          agentsGuidePath: string;
          adapterKitPath: string;
          academicKitPath: string;
          universalAgentPrompt: string;
        };
      };
      expect(emptyBody.ok).toBe(true);
      expect(emptyBody.detected).toEqual([]);
      expect(emptyBody.detectedCount).toBe(0);
      expect(emptyBody.installedCount).toBe(0);
      expect(emptyBody.liveCount).toBe(0);
      expect(emptyBody.dispatchableCount).toBe(0);
      expect(emptyBody.connectedCount).toBe(0);
      expect(emptyBody.localEndpoint.origin).toBe(origin);
      expect(emptyBody.localEndpoint.adapterSpecUrl).toBe(`${origin}/api/workbench-v2/adapter-spec`);
      expect(emptyBody.localEndpoint.mcpHttpUrl).toBe(`${origin}/api/exoskeleton/mcp`);
      expect(emptyBody.localEndpoint.agentsGuidePath).toMatch(/AGENTS\.md$/);
      expect(emptyBody.localEndpoint.adapterKitPath).toMatch(/shells[\\/]ADAPTER_KIT\.md$/);
      expect(emptyBody.localEndpoint.academicKitPath).toMatch(/shells[\\/]ACADEMIC_WRITING_KIT\.md$/);
      expect(emptyBody.localEndpoint.universalAgentPrompt).toContain(origin);
      expect(emptyBody.localEndpoint.universalAgentPrompt).toContain(emptyBody.localEndpoint.agentsGuidePath);
      expect(emptyBody.localEndpoint.universalAgentPrompt).toContain(emptyBody.localEndpoint.adapterKitPath);
      expect(emptyBody.localEndpoint.universalAgentPrompt).toContain(emptyBody.localEndpoint.academicKitPath);
      expect(emptyBody.localEndpoint.universalAgentPrompt.toLowerCase()).not.toContain("github.com");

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
      expect(body.connectedCount).toBe(0);
      expect((body as unknown as { installedCount: number }).installedCount).toBe(1);
      const ids = body.detected.map((x) => x.id);
      expect(ids).toEqual(expect.arrayContaining(["antigravity", "dsh", "cursor", "claude-desktop", "gemini-cli"]));
      expect(ids).not.toContain("claude-code");

      const byId = Object.fromEntries(body.detected.map((x) => [x.id, x]));
      expect((byId["claude-desktop"] as unknown as { installed: boolean; live: boolean }).installed).toBe(true);
      expect(byId["claude-desktop"].connected).toBe(false);
      expect(byId.cursor.connected).toBe(false);
      expect(byId.cursor.canAutoConnect).toBe(true);
      expect(byId.dsh.canAutoConnect).toBe(false);
      expect((byId.dsh as unknown as { installed: boolean; live: boolean }).installed).toBe(false);
      expect((byId.dsh as unknown as { installed: boolean; live: boolean }).live).toBe(false);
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
      expect(connBody.connected).toBe(false);
      expect(connBody).toMatchObject({ installed: true, configured: true, live: false, needsRestart: true });
      expect(connBody.message).toContain("已写入 Cursor 配置");
      expect(connBody.message).toContain("尚未确认在线");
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
      expect(existsSync(join(agyTarget, "ui", "bridge.bundle.js"))).toBe(true);
      expect(existsSync(join(agyTarget, "ui", "app.html"))).toBe(false);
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

    // Verify standalone cockpit includes desktop shell & honest 4-state plain-language onboarding
    const mainHtml = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2", port: 49152 });
    expect(mainHtml.match(EMOJI_RE)).toBeNull();
    expect(mainHtml).not.toMatch(/<(script|link)[^>]+https?:\/\//i);
    const mainScripts = [...mainHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(mainScripts.length).toBeGreaterThanOrEqual(2);
    for (const code of mainScripts) {
      expect(() => new Function(code)).not.toThrow();
    }
    expect(mainHtml).toContain("is-desktop-app");
    expect(mainHtml).toContain('id="desktopWinControls"');
    expect(mainHtml).toContain('id="hostStatusDot"');
    expect(mainHtml).toContain('id="hostStatusText"');
    expect(mainHtml).toContain("/api/exoskeleton/desktop/discover-ais");
    expect(mainHtml).toContain("/api/exoskeleton/desktop/connect-ai");
    expect(mainHtml).toContain("/api/exoskeleton/desktop/direct-brain");
    expect(mainHtml).toContain("正在检查电脑里已经安装的 AI 软件");
    expect(mainHtml).toContain("找到你电脑里的 ");
    expect(mainHtml).toContain("一键装进 ");
    expect(mainHtml).toContain("已配置，尚未确认在线");
    expect(mainHtml).toContain('id="customDirHost"');
    expect(mainHtml).toContain("我重启好了，重新检测");
    expect(mainHtml).toContain("不知道怎么连，或用的是其他 AI 软件？把这句话直接发给你的 AI");
    expect(mainHtml).toContain("一键复制发给我的 AI");
    expect(mainHtml).toContain("给 AI 看的本机接入口明细");
    expect(mainHtml).toContain("没自动搜到？手动指定 AI 软件目录");
    expect(mainHtml).toContain("用接口密钥直接聊天");
    expect(mainHtml).toContain("粘贴接口密钥");
    expect(mainHtml).toContain("带我 30 秒领一个");
    expect(mainHtml).toContain("先免费逛逛");
    expect(mainHtml).toContain("帮我给一段论文或报告去 AI 味儿");
    expect(mainHtml).toContain("每次换 AI 都要重新交代我的习惯，先帮我记一条");
    expect(mainHtml).toContain("我有件要反复微调的活（比如调音场、改长稿）");
    expect(mainHtml).toContain("我想拿手机随时看着电脑干活");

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
    expect(uiHtml).toContain("打开内置使用指南与离线教具");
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

  it("performs end-to-end offline DSH install, rejects fake green light, loads installed DSH shell with auto-reconnect & live dispatch, and uninstalls cleanly", async () => {
    const tmpRoot = makeTempDir("exo-dsh-e2e-");
    const daemonHome = join(tmpRoot, "exo-home");
    const daemonWs = join(tmpRoot, "ws");
    const fakeUserHome = join(tmpRoot, "user-home");
    const fakeDshDir = join(fakeUserHome, ".dsh");
    const fakeProfileDir = join(fakeDshDir, "profiles", "desktop");
    const fakeProfileNm = join(fakeProfileDir, "node_modules");
    mkdirSync(daemonHome, { recursive: true });
    mkdirSync(daemonWs, { recursive: true });
    mkdirSync(fakeProfileNm, { recursive: true });

    // Seed leftover workbench-v2 files that previously caused a false-positive green light
    mkdirSync(join(fakeDshDir, "workbench-v2"), { recursive: true });
    writeFileSync(join(fakeDshDir, "workbench-v2", "config.json"), JSON.stringify({ workspaceDir: daemonWs }), "utf8");
    writeFileSync(join(fakeDshDir, "config.json"), JSON.stringify({ legacyNote: "workbench-v2" }), "utf8");

    // Seed realistic DSH desktop profile package.json with existing user deps & bundles
    const originalDshPkg = {
      name: "dsh-profile-desktop",
      private: true,
      dependencies: {
        "@deepseek-ai/dsh-core": "^1.0.0",
        "user-custom-plugin": "^2.3.4",
      },
      dsh: {
        profile: {
          name: "desktop",
          bundles: ["@deepseek-ai/dsh-core", "user-custom-plugin"],
        },
      },
    };
    const originalDshPkgRaw = `${JSON.stringify(originalDshPkg, null, 2)}\n`;
    const dshPkgPath = join(fakeProfileDir, "package.json");
    writeFileSync(dshPkgPath, originalDshPkgRaw, "utf8");

    const runtimeFilePath = join(daemonHome, "runtime.json");
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: daemonHome,
      workspaceDir: daemonWs,
      runtimeFilePath,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
      aiDiscoveryOpts: { homeDir: fakeUserHome, appDataDir: join(tmpRoot, "appdata") },
    });
    liveDaemons.push(daemon);

    // 1. discover-ais detects DSH, strictly installed: false, live: false, canAutoConnect: true (no fake green!)
    const discBeforeRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`);
    expect(discBeforeRes.status).toBe(200);
    const discBefore = (await discBeforeRes.json()) as {
      ok: boolean;
      detectedCount: number;
      installedCount: number;
      liveCount: number;
      dispatchableCount: number;
      detected: Array<{
        id: string;
        name: string;
        installed: boolean;
        live: boolean;
        dispatchable: boolean;
        needsRestart: boolean;
        canAutoConnect: boolean;
        installReady: boolean;
      }>;
    };
    expect(discBefore.ok).toBe(true);
    expect(discBefore.detectedCount).toBe(1);
    expect(discBefore.installedCount).toBe(0);
    expect(discBefore.liveCount).toBe(0);
    expect(discBefore.dispatchableCount).toBe(0);
    const dshBefore = discBefore.detected.find((x) => x.id === "dsh");
    expect(dshBefore).toBeDefined();
    expect(dshBefore?.installed).toBe(false);
    expect(dshBefore?.live).toBe(false);
    expect(dshBefore?.dispatchable).toBe(false);
    expect(dshBefore?.needsRestart).toBe(false);
    expect(dshBefore?.canAutoConnect).toBe(true);
    expect(dshBefore?.installReady).toBe(true);

    // 2. One-click offline install into DSH
    const connRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/connect-ai`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "dsh" }),
    });
    expect(connRes.status).toBe(200);
    const connBody = (await connRes.json()) as {
      ok: boolean;
      id: string;
      name: string;
      installed: boolean;
      live: boolean;
      needsRestart: boolean;
      backupPath: string;
      message: string;
    };
    expect(connBody.ok).toBe(true);
    expect(connBody.id).toBe("dsh");
    expect(connBody.installed).toBe(true);
    expect(connBody.live).toBe(false);
    expect(connBody.needsRestart).toBe(true);
    expect(connBody.backupPath).toMatch(/package\.json\.exo-backup-.*\.json$/);
    expect(existsSync(connBody.backupPath)).toBe(true);
    expect(readFileSync(connBody.backupPath, "utf8")).toBe(originalDshPkgRaw);

    const installedModDir = join(fakeProfileNm, "dsh-exoskeleton");
    expect(existsSync(join(installedModDir, "package.json"))).toBe(true);
    expect(existsSync(join(installedModDir, "loader", "index.js"))).toBe(true);
    expect(existsSync(join(installedModDir, "dist", "kernel.mjs"))).toBe(true);
    expect(existsSync(join(installedModDir, "cordis.patch.yml"))).toBe(true);

    const updatedPkg = JSON.parse(readFileSync(dshPkgPath, "utf8")) as {
      dependencies: Record<string, string>;
      dsh: { profile: { name: string; bundles: string[] } };
    };
    expect(updatedPkg.dependencies["@deepseek-ai/dsh-core"]).toBe("^1.0.0");
    expect(updatedPkg.dependencies["user-custom-plugin"]).toBe("^2.3.4");
    expect(updatedPkg.dependencies["dsh-exoskeleton"]).toMatch(/^link:/);
    expect(updatedPkg.dsh.profile.bundles).toEqual([
      "@deepseek-ai/dsh-core",
      "user-custom-plugin",
      "dsh-exoskeleton",
    ]);

    const discAfterInstall = (await (await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`)).json()) as {
      installedCount: number;
      liveCount: number;
      dispatchableCount: number;
      detected: Array<{ id: string; installed: boolean; live: boolean; dispatchable: boolean; needsRestart: boolean }>;
    };
    expect(discAfterInstall.installedCount).toBe(1);
    expect(discAfterInstall.liveCount).toBe(0);
    expect(discAfterInstall.dispatchableCount).toBe(0);
    const dshInstalled = discAfterInstall.detected.find((x) => x.id === "dsh");
    expect(dshInstalled?.installed).toBe(true);
    expect(dshInstalled?.live).toBe(false);
    expect(dshInstalled?.needsRestart).toBe(true);

    // 3. Load the actually installed DSH shell from node_modules/dsh-exoskeleton/shells/dsh/index.mjs
    const installedShellUrl = pathToFileURL(join(installedModDir, "shells", "dsh", "index.mjs")).href;
    const dshShellMod = (await import(installedShellUrl)) as {
      createDshShellBridge: (opts: Record<string, unknown>) => {
        start: () => Promise<{ ok: boolean; connected: boolean }>;
        sync: (patch?: Record<string, unknown>) => Promise<{ ok: boolean; connected: boolean }>;
        dispose: () => Promise<unknown>;
        getState: () => { connected: boolean; daemon: { origin?: string } | null };
      };
    };

    // Start local loopback mock DSH command receiver
    const receivedCommands: Array<{ text: string; channel: string }> = [];
    const mockDshServer = http.createServer((req, res) => {
      if (req.url === "/api/workbench-v2/remote/command" && req.method === "POST") {
        let raw = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", () => {
          const parsed = raw ? (JSON.parse(raw) as { text?: string; channel?: string }) : {};
          receivedCommands.push({ text: String(parsed.text || ""), channel: String(parsed.channel || "") });
          res.statusCode = 200;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: true, reply: `DSH 真实回复：已收到「${parsed.text || ""}」` }));
        });
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    liveServers.push(mockDshServer);
    await new Promise<void>((resolveListen, rejectListen) => {
      mockDshServer.once("error", rejectListen);
      mockDshServer.listen(0, "127.0.0.1", () => resolveListen());
    });
    const mockAddr = mockDshServer.address();
    const mockDshPort = typeof mockAddr === "object" && mockAddr ? mockAddr.port : 0;
    const mockDshApiBase = `http://127.0.0.1:${mockDshPort}/api/workbench-v2`;

    // 3a. Verify DSH started BEFORE core daemon auto-reconnects once daemon boots
    const lateHome = join(tmpRoot, "late-exo-home");
    const lateRuntimeFile = join(lateHome, "runtime.json");
    const lateBridge = dshShellMod.createDshShellBridge({
      workspaceDir: daemonWs,
      runtimeFilePath: lateRuntimeFile,
      callbackUrl: mockDshApiBase,
      autoStartDaemon: false,
      enableReconnect: true,
      reconnectIntervalMs: 80,
    });
    try {
      const earlyStart = await lateBridge.start();
      expect(earlyStart.connected).toBe(false);
      const lateDaemon = await startExoskeletonDaemon({
        host: "127.0.0.1",
        port: 0,
        homeDir: lateHome,
        workspaceDir: daemonWs,
        runtimeFilePath: lateRuntimeFile,
        legacyEndpointPath: null,
        registerSignalHandlers: false,
      });
      liveDaemons.push(lateDaemon);
      let reconnected = false;
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (lateBridge.getState().connected && lateBridge.getState().daemon?.origin === lateDaemon.origin) {
          reconnected = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      expect(reconnected).toBe(true);
    } finally {
      await lateBridge.dispose();
    }

    // 3b. Connect installed DSH shell to primary isolated daemon via sync() fallback & dispatch live command
    const liveDshBridge = dshShellMod.createDshShellBridge({
      workspaceDir: daemonWs,
      runtimeFilePath,
      autoStartDaemon: false,
      enableReconnect: false,
    });
    try {
      const syncReg = await liveDshBridge.sync({ callbackUrl: mockDshApiBase });
      expect(syncReg.ok).toBe(true);
      expect(syncReg.connected).toBe(true);

      const discLive = (await (await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`)).json()) as {
        installedCount: number;
        liveCount: number;
        dispatchableCount: number;
        detected: Array<{ id: string; installed: boolean; live: boolean; dispatchable: boolean; needsRestart: boolean }>;
      };
      expect(discLive.installedCount).toBe(1);
      expect(discLive.liveCount).toBe(1);
      expect(discLive.dispatchableCount).toBe(1);
      const dshLive = discLive.detected.find((x) => x.id === "dsh");
      expect(dshLive?.installed).toBe(true);
      expect(dshLive?.live).toBe(true);
      expect(dshLive?.dispatchable).toBe(true);
      expect(dshLive?.needsRestart).toBe(false);

      const dispRes = await fetch(`${daemon.origin}/api/exoskeleton/cockpit/dispatch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "帮我检查论文绪论的 AI 味儿" }),
      });
      expect(dispRes.status).toBe(200);
      const dispBody = (await dispRes.json()) as {
        ok: boolean;
        forwarded: boolean;
        hostId: string;
        reply: string;
      };
      expect(dispBody.ok).toBe(true);
      expect(dispBody.forwarded).toBe(true);
      expect(dispBody.hostId).toBe("dsh");
      expect(dispBody.reply).toBe("DSH 真实回复：已收到「帮我检查论文绪论的 AI 味儿」");
      expect(receivedCommands).toHaveLength(1);
      expect(receivedCommands[0].text).toBe("帮我检查论文绪论的 AI 味儿");
    } finally {
      await liveDshBridge.dispose();
    }

    // 4. Clean uninstall preserves existing user deps & bundles and restores original package.json
    const disRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/disconnect-ai`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "dsh" }),
    });
    expect(disRes.status).toBe(200);
    const disBody = (await disRes.json()) as {
      ok: boolean;
      id: string;
      installed: boolean;
      restoredFromBackup: boolean;
    };
    expect(disBody.ok).toBe(true);
    expect(disBody.id).toBe("dsh");
    expect(disBody.installed).toBe(false);
    expect(disBody.restoredFromBackup).toBe(true);
    expect(existsSync(installedModDir)).toBe(false);
    expect(readFileSync(dshPkgPath, "utf8")).toBe(originalDshPkgRaw);

    const discAfterUninstall = (await (await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`)).json()) as {
      installedCount: number;
      liveCount: number;
      localEndpoint: { origin: string; runtimeFilePath: string; universalAgentPrompt: string };
      detected: Array<{ id: string; installed: boolean; live: boolean; needsRestart: boolean }>;
    };
    expect(discAfterUninstall.installedCount).toBe(0);
    expect(discAfterUninstall.liveCount).toBe(0);
    expect(discAfterUninstall.localEndpoint.origin).toBe(daemon.origin);
    expect(discAfterUninstall.localEndpoint.runtimeFilePath).toBe(runtimeFilePath);
    expect(discAfterUninstall.localEndpoint.universalAgentPrompt).toContain(daemon.origin);
    expect(discAfterUninstall.localEndpoint.universalAgentPrompt).toContain(runtimeFilePath);
    const dshAfter = discAfterUninstall.detected.find((x) => x.id === "dsh");
    expect(dshAfter?.installed).toBe(false);
    expect(dshAfter?.live).toBe(false);
    expect(dshAfter?.needsRestart).toBe(false);

    // 5. Verify customDir targeted install for DSH outside default ~/.dsh + expanded directory detection
    const customDshRoot = join(tmpRoot, "custom-dsh-install");
    const customProfileDir = join(customDshRoot, "profiles", "desktop");
    mkdirSync(join(customProfileDir, "node_modules"), { recursive: true });
    writeFileSync(join(customProfileDir, "package.json"), originalDshPkgRaw, "utf8");

    const customConnRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/connect-ai`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "dsh", customDir: customDshRoot }),
    });
    expect(customConnRes.status).toBe(200);
    const customConnBody = (await customConnRes.json()) as { ok: boolean; installed: boolean; configPath: string };
    expect(customConnBody.ok).toBe(true);
    expect(customConnBody.installed).toBe(true);
    expect(customConnBody.configPath).toBe(join(customProfileDir, "package.json"));
    expect(existsSync(join(customProfileDir, "node_modules", "dsh-exoskeleton", "loader", "index.js"))).toBe(true);

    // discover-ais recognizes the customDir installation via saved backup record
    const discCustom = (await (await fetch(`${daemon.origin}/api/exoskeleton/desktop/discover-ais`)).json()) as {
      installedCount: number;
      detected: Array<{ id: string; installed: boolean; configPath: string }>;
    };
    expect(discCustom.installedCount).toBe(1);
    expect(discCustom.detected.find((x) => x.id === "dsh")?.configPath).toBe(join(customProfileDir, "package.json"));

    // Cleanly uninstall customDir DSH
    const customDisRes = await fetch(`${daemon.origin}/api/exoskeleton/desktop/disconnect-ai`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "dsh" }),
    });
    expect(customDisRes.status).toBe(200);
    expect(existsSync(join(customProfileDir, "node_modules", "dsh-exoskeleton"))).toBe(false);
    expect(readFileSync(join(customProfileDir, "package.json"), "utf8")).toBe(originalDshPkgRaw);

    // 6. Verify expanded read-only directory scan (DSH_HOME + LOCALAPPDATA\Programs\Antigravity)
    const scanRoot = makeTempDir("exo-scan-expanded-");
    const scanHome = join(scanRoot, "home");
    const scanLocalAppData = join(scanRoot, "localappdata");
    const envDshHome = join(scanRoot, "portable-dsh");
    mkdirSync(join(envDshHome, "profiles", "work"), { recursive: true });
    writeFileSync(join(envDshHome, "profiles", "work", "package.json"), originalDshPkgRaw, "utf8");
    mkdirSync(join(scanLocalAppData, "Programs", "Antigravity"), { recursive: true });
    mkdirSync(scanHome, { recursive: true });

    const scanWs = createHttpWebServerAdapter();
    const scanApi = mountAiDiscoveryRoutes(scanWs, {
      exoHome: join(scanRoot, "exo"),
      homeDir: scanHome,
      appDataDir: join(scanRoot, "appdata"),
      localAppDataDir: scanLocalAppData,
      env: { DSH_HOME: envDshHome },
    });
    try {
      const scanRes = scanApi.discoverAis() as {
        detectedCount: number;
        detected: Array<{ id: string; tier: string; canAutoConnect: boolean; configPath: string }>;
      };
      expect(scanRes.detectedCount).toBe(2);
      const scanDsh = scanRes.detected.find((x) => x.id === "dsh");
      const scanAgy = scanRes.detected.find((x) => x.id === "antigravity");
      expect(scanDsh?.tier).toBe("primary");
      expect(scanDsh?.canAutoConnect).toBe(true);
      expect(scanDsh?.configPath).toBe(join(envDshHome, "profiles", "work", "package.json"));
      expect(scanAgy?.tier).toBe("primary");
      expect(scanAgy?.canAutoConnect).toBe(true);
    } finally {
      scanApi.dispose();
    }
  }, 25_000);
});
