#!/usr/bin/env node
/**
 * Isolated end-to-end stdio test for Antigravity L1 Thin Shell (`shells/antigravity/server/mcp-server.mjs`).
 *
 * Spawns an isolated temporary Exoskeleton Core Daemon (never touching user `~/.exoskeleton/`),
 * communicates with `server/mcp-server.mjs` over real stdio JSON-RPC 2.0, verifies every required
 * handshake, resource, tool, registration/unregistration lifecycle, and cleans up all temp state.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = resolve(TEST_DIR, "..");
const REPO_ROOT = resolve(SHELL_ROOT, "..", "..");
const MCP_SERVER_SCRIPT = process.env.EXOSKELETON_TEST_SERVER_SCRIPT
  ? resolve(process.env.EXOSKELETON_TEST_SERVER_SCRIPT)
  : join(SHELL_ROOT, "server", "mcp-server.mjs");
const DAEMON_SERVER_SCRIPT = join(REPO_ROOT, "daemon", "server.mjs");
const MCP_BRIDGE_SCRIPT = join(REPO_ROOT, "scripts", "mcp-bridge.mjs");

class StdioMcpClient {
  constructor(scriptPath, env) {
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutNoise = [];
    this.stderrLines = [];
    this.child = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...env },
    });
    this.rl = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        this.stdoutNoise.push(line);
        return;
      }
      if (msg && typeof msg.id === "number" && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          const err = new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`);
          err.rpcError = msg.error;
          entry.reject(err);
        } else {
          entry.resolve(msg.result);
        }
      }
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderrLines.push(String(chunk));
    });
  }

  request(method, params = {}, timeoutMs = 15000) {
    const id = this.nextId++;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectReq(new Error(`Timeout waiting for ${method} (id=${id}); stderr=${this.stderrLines.join("")}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  notify(method, params = {}) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async close() {
    if (this.child.exitCode !== null) return;
    await new Promise((resolveClose) => {
      const killTimer = setTimeout(() => {
        try { this.child.kill("SIGKILL"); } catch { /* ignore */ }
        resolveClose();
      }, 4000);
      this.child.once("exit", () => {
        clearTimeout(killTimer);
        resolveClose();
      });
      try { this.child.stdin.end(); } catch { /* ignore */ }
    });
  }
}

async function run() {
  const tmpRoot = mkdtempSync(join(tmpdir(), "exo-agy-mcp-test-"));
  const tmpHome = join(tmpRoot, "exo-home");
  const tmpWs = join(tmpRoot, "workspace");
  mkdirSync(tmpHome, { recursive: true });
  mkdirSync(tmpWs, { recursive: true });

  const daemonMod = await import(pathToFileURL(DAEMON_SERVER_SCRIPT).href);
  let daemon = null;
  let client = null;

  try {
    daemon = await daemonMod.startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: tmpHome,
      workspaceDir: tmpWs,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
    });
    console.log(`[test] isolated daemon up at ${daemon.origin} (pid=${daemon.pid})`);

    client = new StdioMcpClient(MCP_SERVER_SCRIPT, {
      EXOSKELETON_HOME: tmpHome,
      EXOSKELETON_RUNTIME_FILE: daemon.runtimeFilePath,
      EXOSKELETON_WORKSPACE: tmpWs,
      EXOSKELETON_REPO_ROOT: REPO_ROOT,
    });

    // 1. initialize
    const init = await client.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test-harness", version: "1.0.0" },
    });
    assert.equal(init.protocolVersion, "2025-03-26");
    assert.ok(init.capabilities?.tools, "server must declare tools capability");
    assert.ok(init.capabilities?.resources, "server must declare resources capability");
    client.notify("notifications/initialized", {});
    console.log("[pass] 1. initialize handshake & capabilities");

    // 2. tools/list
    const listRes = await client.request("tools/list", {});
    const tools = listRes.tools || [];
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const requiredName of ["open_exoskeleton", "exo_memory", "exo_exec", "exo_bus", "exo_organ", "exo_app_rpc"]) {
      assert.ok(byName.has(requiredName), `missing tool: ${requiredName}`);
    }
    const openTool = byName.get("open_exoskeleton");
    assert.equal(openTool._meta?.ui?.resourceUri, "ui://exoskeleton/panel.html");
    const entrypoints = openTool._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
    assert.ok(
      entrypoints.some((e) => e.type === "aux_pane" && e.title === "外骨骼" && e.hideFloatingComposer === true),
      "open_exoskeleton must declare aux_pane entrypoint with hideFloatingComposer: true",
    );
    assert.ok(
      entrypoints.some((e) => e.type === "global" && e.title === "外骨骼"),
      "open_exoskeleton must declare global entrypoint",
    );
    const rpcTool = byName.get("exo_app_rpc");
    assert.deepEqual(rpcTool._meta?.ui?.visibility, ["app"], "exo_app_rpc must be app-only");
    console.log(`[pass] 2. tools/list (${tools.length} tools & exact _meta verified)`);

    // 3. resources/list & resources/read
    const resList = await client.request("resources/list", {});
    const panelResMeta = (resList.resources || []).find((r) => r.uri === "ui://exoskeleton/panel.html");
    assert.ok(panelResMeta, "ui://exoskeleton/panel.html must appear in resources/list");
    assert.equal(panelResMeta.mimeType, "text/html;profile=mcp-app");

    const resRead = await client.request("resources/read", { uri: "ui://exoskeleton/panel.html" });
    const content0 = resRead.contents?.[0];
    assert.equal(content0?.uri, "ui://exoskeleton/panel.html");
    assert.equal(content0?.mimeType, "text/html;profile=mcp-app");
    assert.ok(typeof content0?.text === "string" && content0.text.includes("<!doctype html>"), "HTML content invalid");
    assert.ok(Buffer.byteLength(content0.text, "utf8") < 10 * 1024 * 1024, "HTML exceeds 10 MiB limit");
    assert.ok(!content0.text.includes("localStorage"), "MCP App HTML must not use localStorage");
    assert.ok(!content0.text.includes("http://127.0.0.1"), "MCP App HTML must not hardcode loopback fetch");
    const coloredEmojiRe = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.equal(content0.text.match(coloredEmojiRe), null, "MCP App HTML must contain zero colored emoji");
    assert.ok(content0.text.includes("手机连上同一 Wi-Fi 后自动亮起"), "MCP App HTML must display offline Wi-Fi hint");
    assert.ok(content0.text.includes("复制连接码"), "MCP App HTML must include copy-pair-code button");
    assert.ok(content0.text.includes("data-requires-mobile"), "MCP App HTML must mark online-dependent mobile controls");
    assert.ok(content0.text.includes("precomputedPairCode"), "MCP App HTML must render precomputedPairCode directly");
    console.log(`[pass] 3. resources/read ui://exoskeleton/panel.html (${(Buffer.byteLength(content0.text, "utf8") / 1024).toFixed(1)} KB)`);

    // 4. open_exoskeleton zero-arg call
    const openRes = await client.request("tools/call", { name: "open_exoskeleton", arguments: {} });
    assert.notEqual(openRes.isError, true, "open_exoskeleton should succeed");
    assert.equal(openRes.structuredContent?.daemon?.online, true);
    assert.equal(openRes.structuredContent?.daemon?.port, daemon.port);
    assert.ok(
      openRes.structuredContent?.shells?.some((s) => s.hostId === "antigravity"),
      "antigravity shell must be registered",
    );
    console.log("[pass] 4. tools/call open_exoskeleton({})");

    // 5. exo_bus(capabilities)
    const capRes = await client.request("tools/call", { name: "exo_bus", arguments: { op: "capabilities" } });
    assert.notEqual(capRes.isError, true);
    const agyShell = capRes.structuredContent?.shells?.antigravity;
    assert.equal(agyShell?.connected, true);
    assert.deepEqual(
      agyShell?.capabilities,
      ["mcp.tools", "session.sendMessage", "ui.embedPane", "ui.globalApp"],
    );
    console.log("[pass] 5. tools/call exo_bus(capabilities) verified shell registration & capabilities");

    // 6. exo_app_rpc(snapshot)
    const snapRes = await client.request("tools/call", { name: "exo_app_rpc", arguments: { action: "snapshot" } });
    assert.notEqual(snapRes.isError, true);
    assert.equal(snapRes.structuredContent?.ok, true);
    assert.equal(snapRes.structuredContent?.daemon?.origin, daemon.origin);
    assert.ok(snapRes.structuredContent?.parts?.total > 0, "daemon should report mounted parts");
    assert.equal(snapRes.structuredContent?.mobile?.online, false, "isolated daemon starts with mobile offline/unpaired");
    assert.match(
      String(snapRes.structuredContent?.mobile?.precomputedPairCode || ""),
      /^\d{6}$/,
      "snapshot must expose a ready 6-digit precomputedPairCode even while mobile is offline/unpaired",
    );
    console.log(`[pass] 6. tools/call exo_app_rpc(snapshot) (parts=${snapRes.structuredContent.parts.total}, pairCode=${snapRes.structuredContent.mobile.precomputedPairCode})`);

    // 7. exo_memory + exo_organ + exo_exec(state/preview)
    const saveRes = await client.request("tools/call", {
      name: "exo_memory",
      arguments: {
        op: "save",
        mountId: "builtin.memory",
        path: "wiki/agy-shell-check.md",
        content: "# 反重力薄壳自检\n\n确认外骨骼独立中枢资料库读写正常。",
      },
    });
    assert.notEqual(saveRes.isError, true, "exo_memory(save) should succeed");
    const searchRes = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "search", query: "反重力薄壳自检" },
    });
    assert.notEqual(searchRes.isError, true);
    assert.ok((searchRes.structuredContent?.data?.count ?? 0) >= 1, "exo_memory(search) should find saved note");

    const organList = await client.request("tools/call", { name: "exo_organ", arguments: { op: "list" } });
    assert.notEqual(organList.isError, true);
    assert.ok((organList.structuredContent?.total ?? 0) > 0);

    const organSpec = await client.request("tools/call", { name: "exo_organ", arguments: { op: "adapter_spec" } });
    assert.notEqual(organSpec.isError, true);
    assert.equal(organSpec.structuredContent?.name, "exoskeleton-core-daemon");

    // 7a. Verify exo_organ(op="assemble" | "surface_state") & exo_app_rpc(surface_*) end-to-end
    const organAssemble = await client.request("tools/call", {
      name: "exo_organ",
      arguments: {
        op: "assemble",
        modules: ["glass", "undo", "mobile"],
        reason: "端到端显示任务进度与撤销修改",
        goal: "核验全端功能面板闭环",
        attentionState: "hands_off",
        lastActionSummary: "正在跑 MCP 端到端断言",
        steps: [
          { title: "挂载中枢装配态", status: "done", elapsedSec: 8 },
          { title: "核验 MCP 装配闭环", status: "in_progress" },
          { title: "双态实拍验收", status: "pending" },
        ],
        lanes: [
          { id: "lane-a", name: "后端校验", status: "running", step: "校验 surface/state" },
          { id: "lane-b", name: "决策核对", status: "waiting", step: "等待确认发布" },
        ],
        artifacts: [
          { kind: "file", label: "daemon/surface-routes.mjs", detail: "已落盘" },
        ],
      },
    });
    assert.notEqual(organAssemble.isError, true, `exo_organ(assemble) failed: ${JSON.stringify(organAssemble)}`);
    assert.equal(organAssemble.structuredContent?.ok, true);
    assert.ok(organAssemble.structuredContent?.assembled?.some((m) => m.id === "glass"));
    assert.ok(organAssemble.structuredContent?.assembled?.some((m) => m.id === "undo"));
    assert.equal(organAssemble.structuredContent?.taskGlass?.goal, "核验全端功能面板闭环");
    assert.equal(organAssemble.structuredContent?.taskGlass?.lanes?.[0]?.id, "lane-b");

    const organSurface = await client.request("tools/call", { name: "exo_organ", arguments: { op: "surface_state" } });
    assert.notEqual(organSurface.isError, true);
    assert.equal(organSurface.structuredContent?.taskGlass?.attentionState, "hands_off");
    assert.equal(organSurface.structuredContent?.catalog?.length, 6);

    const rpcPin = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "surface_pin", moduleId: "glass", pinned: true },
    });
    assert.notEqual(rpcPin.isError, true);
    assert.ok(rpcPin.structuredContent?.surface?.assembled?.some((m) => m.id === "glass" && m.pinned === true));

    const rpcSurfaceState = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "surface_state" },
    });
    assert.notEqual(rpcSurfaceState.isError, true);
    assert.equal(rpcSurfaceState.structuredContent?.surface?.taskGlass?.goal, "核验全端功能面板闭环");

    const execState = await client.request("tools/call", { name: "exo_exec", arguments: { op: "state" } });
    assert.notEqual(execState.isError, true);
    assert.equal(execState.structuredContent?.daemon?.online, true);

    const execPreview = await client.request("tools/call", { name: "exo_exec", arguments: { op: "preview", previewOp: "list" } });
    assert.notEqual(execPreview.isError, true);

    // 7b. Verify exo_exec schema exposes bg_scroll_collect + maxPages + stopKeywords
    const execTool = byName.get("exo_exec");
    assert.ok(String(execTool?.inputSchema?.properties?.mobileOp?.description || "").includes("bg_scroll_collect"));
    assert.ok(execTool?.inputSchema?.properties?.maxPages, "exo_exec must accept maxPages");
    assert.ok(execTool?.inputSchema?.properties?.stopKeywords, "exo_exec must accept stopKeywords");

    // 7c. Verify exo_memory(op="sync") + exo_app_rpc cortex-first vault_list/search/read + exo_bus(timeline)
    const syncStatusRes = await client.request("tools/call", { name: "exo_memory", arguments: { op: "sync", syncAction: "status" } });
    assert.notEqual(syncStatusRes.isError, true, "exo_memory(sync status) should succeed");
    assert.equal(syncStatusRes.structuredContent?.backend, "cortex");

    const syncTargetDir = join(tmpRoot, "cortex-sync-mirror");
    const syncCfgRes = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "sync", syncAction: "configure", syncMode: "local-dir", targetDir: syncTargetDir },
    });
    assert.notEqual(syncCfgRes.isError, true, "exo_memory(sync configure) should succeed");
    const syncRunRes = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "sync", syncAction: "sync" },
    });
    assert.notEqual(syncRunRes.isError, true, "exo_memory(sync run) should succeed");
    assert.equal(syncRunRes.structuredContent?.data?.ok, true);

    const rpcVaultList = await client.request("tools/call", { name: "exo_app_rpc", arguments: { action: "vault_list" } });
    assert.notEqual(rpcVaultList.isError, true);
    assert.equal(rpcVaultList.structuredContent?.backend, "cortex");

    const rpcVaultSearch = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "vault_search", query: "反重力薄壳自检" },
    });
    assert.notEqual(rpcVaultSearch.isError, true);
    assert.equal(rpcVaultSearch.structuredContent?.backend, "cortex");

    const rpcVaultRead = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "vault_read", path: "cortex/00_INDEX.md" },
    });
    assert.notEqual(rpcVaultRead.isError, true);
    assert.equal(rpcVaultRead.structuredContent?.backend, "cortex");

    const busTimeline = await client.request("tools/call", { name: "exo_bus", arguments: { op: "timeline" } });
    assert.notEqual(busTimeline.isError, true);
    assert.ok(Array.isArray(busTimeline.structuredContent?.timeline));

    // 7d. Verify exo_bus(op="directory" | "borrow") — zero added top-level tools + live bridge RPC roundtrip
    assert.equal(tools.length, 6, "top-level MCP tool count must stay strictly orthogonal (5 model + 1 app-only)");
    const busTool = byName.get("exo_bus");
    assert.ok(busTool?.inputSchema?.properties?.op?.enum?.includes("directory"), "exo_bus must expose directory op");
    assert.ok(busTool?.inputSchema?.properties?.op?.enum?.includes("borrow"), "exo_bus must expose borrow op");

    const dirEmpty = await client.request("tools/call", { name: "exo_bus", arguments: { op: "directory" } });
    assert.notEqual(dirEmpty.isError, true, "exo_bus(directory) should succeed");
    assert.equal(dirEmpty.structuredContent?.ok, true);
    assert.ok(Array.isArray(dirEmpty.structuredContent?.ecosystemGuides) && dirEmpty.structuredContent.ecosystemGuides.length >= 5);

    const borrowMissing = await client.request("tools/call", {
      name: "exo_bus",
      arguments: { op: "borrow", capability: "browser.control", task: "打开首页" },
    });
    assert.notEqual(borrowMissing.isError, true, "honest no_provider degradation should return structured guide");
    assert.equal(borrowMissing.structuredContent?.ok, false);
    assert.equal(borrowMissing.structuredContent?.borrowed, false);
    assert.equal(borrowMissing.structuredContent?.reason, "no_provider");
    assert.ok(String(borrowMissing.structuredContent?.ecosystemGuide?.guidePath || "").includes("ECOSYSTEM_REUSE_KIT.md"));

    const bridgeMod = await import(pathToFileURL(join(REPO_ROOT, "shells", "examples", "borrow-bridge-template.mjs")).href);
    const liveBridge = await bridgeMod.startBorrowBridge({
      hostId: "mcp-rpc-demo",
      hostName: "MCP 联调薄桥",
      capabilityId: "demo.mcp_echo",
      runtimeFilePath: daemon.runtimeFilePath,
    });
    try {
      const dirWithBridge = await client.request("tools/call", { name: "exo_bus", arguments: { op: "directory" } });
      assert.ok(
        dirWithBridge.structuredContent?.borrowable?.some((b) => b.capability === "demo.mcp_echo"),
        "directory must list live RPC bridge capability",
      );
      const borrowDry = await client.request("tools/call", {
        name: "exo_bus",
        arguments: { op: "borrow", capability: "demo.mcp_echo", dryRun: true },
      });
      assert.equal(borrowDry.structuredContent?.ok, true);
      assert.equal(borrowDry.structuredContent?.dryRun, true);
      assert.equal(borrowDry.structuredContent?.mode, "rpc");

      const borrowRun = await client.request("tools/call", {
        name: "exo_bus",
        arguments: { op: "borrow", capability: "demo.mcp_echo", action: "echo", args: { tag: "mcp" }, task: "来自反重力联调" },
      });
      assert.notEqual(borrowRun.isError, true, `exo_bus(borrow) failed: ${JSON.stringify(borrowRun)}`);
      assert.equal(borrowRun.structuredContent?.ok, true);
      assert.equal(borrowRun.structuredContent?.borrowed, true);
      assert.equal(borrowRun.structuredContent?.provider?.hostId, "mcp-rpc-demo");
      assert.ok(String(borrowRun.structuredContent?.reply || "").includes("来自反重力联调"));
    } finally {
      await liveBridge.stop();
    }

    console.log("[pass] 7. exo_memory(save/search/sync) / exo_app_rpc(cortex) / exo_organ / exo_exec / exo_bus(timeline/directory/borrow) verified");

    // 7e. Verify app-only exo_app_rpc mobile_hosts / mobile_chat / mobile_approve forwarding
    const rpcMobileHosts = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "mobile_hosts" },
    });
    assert.notEqual(rpcMobileHosts.isError, true, `mobile_hosts failed: ${JSON.stringify(rpcMobileHosts)}`);
    assert.equal(rpcMobileHosts.structuredContent?.ok, true);
    assert.ok(Array.isArray(rpcMobileHosts.structuredContent?.hosts), "mobile_hosts must return hosts array");
    assert.ok(
      rpcMobileHosts.structuredContent.hosts.some((h) => h.hostId === "antigravity"),
      "mobile_hosts should include registered antigravity host",
    );

    const rpcMobileChat = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "mobile_chat", targetHostId: "auto", text: "来自反重力薄壳手机竖屏联调指令" },
    });
    assert.notEqual(rpcMobileChat.isError, true, `mobile_chat failed: ${JSON.stringify(rpcMobileChat)}`);
    assert.equal(rpcMobileChat.structuredContent?.ok, true);
    assert.ok(String(rpcMobileChat.structuredContent?.reply || "").length > 0, "mobile_chat must return reply");

    const rpcMobileApprove = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "mobile_approve", questionId: "q-mcp-demo", choice: "同意" },
    });
    assert.notEqual(rpcMobileApprove.isError, true, `mobile_approve failed: ${JSON.stringify(rpcMobileApprove)}`);
    assert.equal(rpcMobileApprove.structuredContent?.ok, true);
    assert.equal(rpcMobileApprove.structuredContent?.recorded, true);
    console.log("[pass] 7e. exo_app_rpc(mobile_hosts / mobile_chat / mobile_approve) verified");

    // 7f. Verify Stage-1 >12KB auto-externalize to tape/blobs, exo_organ(call), and exo_app_rpc(memory_sync/mark_stale)
    const bigLines = Array.from({ length: 260 }, (_, i) => `第 ${i + 1} 行：外骨骼大输出自动外置阶段一测试数据段落_payload_${i}`).join("\n");
    const bigSave = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "propose", path: "domains/stage1-large.md", content: `# 大文档测试\n\n${bigLines}` },
    });
    assert.notEqual(bigSave.isError, true, "saving large cortex doc should succeed");
    const bigRead = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "read", path: "cortex/domains/stage1-large.md", lineStart: 1, lineEnd: 300, maxChars: 24000 },
    });
    assert.notEqual(bigRead.isError, true, "reading large doc should succeed");
    assert.ok(bigRead.structuredContent?.externalizedBlob?.fileId, "oversized (>12KB) tool output must be auto-externalized to tape/blobs");
    assert.ok(String(bigRead.content?.[0]?.text || "").includes("file_id="), "externalized output must include file_id pointer");
    const blobReadBack = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "read", path: bigRead.structuredContent.externalizedBlob.path, lineStart: 1, lineEnd: 5 },
    });
    assert.notEqual(blobReadBack.isError, true, "reading back externalized blob should succeed");
    assert.ok(String(blobReadBack.content?.[0]?.text || "").includes("第 1 行"), "blob read-back must return original content");

    const organCallRes = await client.request("tools/call", {
      name: "exo_organ",
      arguments: { op: "call", organId: "wb_ticket", action: "snapshot", args: {} },
    });
    assert.notEqual(organCallRes.isError, true, `exo_organ(call) failed: ${JSON.stringify(organCallRes)}`);
    assert.equal(organCallRes.structuredContent?.via, "kernel_organ");

    const rpcMemSync = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "memory_sync", syncAction: "status" },
    });
    assert.notEqual(rpcMemSync.isError, true, "exo_app_rpc(memory_sync) should succeed");
    assert.equal(rpcMemSync.structuredContent?.ok, true);

    const rpcMarkStale = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "memory_mark_stale", path: "cortex/domains/stage1-large.md", confirmed: true },
    });
    assert.notEqual(rpcMarkStale.isError, true, "exo_app_rpc(memory_mark_stale) should succeed");
    assert.equal(rpcMarkStale.structuredContent?.ok, true);
    console.log("[pass] 7f. Stage-1 >12KB blob externalize, exo_organ(call), and exo_app_rpc(memory_sync/mark_stale) verified");

    // 7g. Verify exo_app_rpc(action="daemon_http") allowlisted pass-through & strict path/method blocking
    const dhHealth = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "GET", path: "/health" },
    });
    assert.notEqual(dhHealth.isError, true, `daemon_http /health failed: ${JSON.stringify(dhHealth)}`);
    assert.equal(dhHealth.structuredContent?.ok, true);
    assert.equal(dhHealth.structuredContent?.__httpStatus, 200);
    assert.equal(dhHealth.structuredContent?.origin, daemon.origin);
    assert.equal(dhHealth.structuredContent?.uiUrl, daemon.uiUrl);

    const dhNotFound = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "GET", path: "/api/exoskeleton/__nonexistent_probe__" },
    });
    assert.notEqual(dhNotFound.isError, true, "daemon_http must pass through non-2xx HTTP status and JSON body instead of flattening to error");
    assert.equal(dhNotFound.structuredContent?.__httpStatus, 404);
    assert.equal(dhNotFound.structuredContent?.__httpOk, false);

    const dhDelete = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "DELETE", path: "/api/exoskeleton/__nonexistent_delete__" },
    });
    assert.notEqual(dhDelete.isError, true, "daemon_http must allow DELETE to pass through to daemon");
    assert.equal(typeof dhDelete.structuredContent?.__httpStatus, "number");

    const dhSafety = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "GET", path: "/api/exoskeleton/safety/status" },
    });
    assert.notEqual(dhSafety.isError, true, `daemon_http safety/status failed: ${JSON.stringify(dhSafety)}`);
    assert.equal(dhSafety.structuredContent?.ok, true);
    assert.equal(typeof dhSafety.structuredContent?.halted, "boolean");

    const dhProbe = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "POST", path: "/api/exoskeleton/memory/probe", body: { query: "反重力薄壳自检", maxHits: 5 } },
    });
    assert.notEqual(dhProbe.isError, true, `daemon_http memory/probe failed: ${JSON.stringify(dhProbe)}`);
    assert.equal(dhProbe.structuredContent?.ok, true);

    const dhOrgan = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "POST", path: "/api/exoskeleton/organ/call", body: { organId: "wb_ticket", action: "snapshot", args: {} } },
    });
    assert.notEqual(dhOrgan.isError, true, `daemon_http organ/call failed: ${JSON.stringify(dhOrgan)}`);
    assert.equal(dhOrgan.structuredContent?.ok, true);
    assert.equal(dhOrgan.structuredContent?.via, "kernel_organ");

    const dhPairUri = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method: "GET", path: "/api/workbench-v2/mobile/pair-uri" },
    });
    assert.notEqual(dhPairUri.isError, true, `daemon_http pair-uri failed: ${JSON.stringify(dhPairUri)}`);
    assert.ok(String(dhPairUri.structuredContent?.pairUri || "").startsWith("exo://pair"), "daemon_http should allow app-only /api/workbench-v2/*");

    for (const badReq of [
      { action: "daemon_http", method: "GET", path: "/etc/passwd" },
      { action: "daemon_http", method: "GET", path: "/health/extra" },
      { action: "daemon_http", method: "GET", path: "api/exoskeleton/safety/status" },
      { action: "daemon_http", method: "GET", path: "http://evil.com/api/exoskeleton/safety/status" },
      { action: "daemon_http", method: "GET", path: "//evil.com/api/exoskeleton/safety/status" },
      { action: "daemon_http", method: "GET", path: "/api/exoskeleton/../health" },
      { action: "daemon_http", method: "GET", path: "/api/exoskeleton/%2e%2e/secret" },
      { action: "daemon_http", method: "PATCH", path: "/api/exoskeleton/safety/status" },
      { action: "daemon_http", method: "TRACE", path: "/api/exoskeleton/safety/status" },
    ]) {
      const blockedRes = await client.request("tools/call", { name: "exo_app_rpc", arguments: badReq });
      assert.equal(blockedRes.isError, true, `daemon_http must block ${JSON.stringify(badReq)}`);
      assert.equal(blockedRes.structuredContent?.blocked, true, `daemon_http must flag blocked=true for ${JSON.stringify(badReq)}`);
    }

    // Verify exo_memory(op="probe") and blindReview through thin core MCP forwarding
    const memProbeRes = await client.request("tools/call", {
      name: "exo_memory",
      arguments: { op: "probe", query: "反重力薄壳自检", blindReview: true, maxHits: 5 },
    });
    assert.notEqual(memProbeRes.isError, true, `exo_memory(probe) failed: ${JSON.stringify(memProbeRes)}`);
    assert.equal(memProbeRes.structuredContent?.ok, true);
    console.log("[pass] 7g. exo_app_rpc(daemon_http) allowlist pass-through, security blocks, and exo_memory(probe) verified");

    // 7h. End-to-end stdio test for thin L2 bridge scripts/mcp-bridge.mjs against isolated daemon
    const bridgeClient = new StdioMcpClient(MCP_BRIDGE_SCRIPT, {
      EXOSKELETON_HOME: tmpHome,
      EXOSKELETON_RUNTIME_FILE: daemon.runtimeFilePath,
      EXOSKELETON_WORKSPACE: tmpWs,
      EXOSKELETON_NO_AUTO_START: "1",
    });
    try {
      const bInit = await bridgeClient.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "l2-bridge-test", version: "1.0.0" },
      });
      assert.equal(bInit.serverInfo?.name, "exoskeleton-core-mcp");
      bridgeClient.notify("notifications/initialized", {});

      const bList = await bridgeClient.request("tools/list", {});
      assert.deepEqual(
        (bList.tools || []).map((t) => t.name),
        ["exo_memory", "exo_exec", "exo_bus", "exo_organ"],
        "scripts/mcp-bridge.mjs must expose strictly the 4 orthogonal core primitives",
      );

      const bOrgan = await bridgeClient.request("tools/call", {
        name: "exo_organ",
        arguments: { op: "list" },
      });
      assert.notEqual(bOrgan.isError, true, `mcp-bridge exo_organ(list) failed: ${JSON.stringify(bOrgan)}`);
      assert.ok((bOrgan.structuredContent?.total ?? 0) > 0, "mcp-bridge exo_organ(list) must return live mounted parts");
      assert.equal(bridgeClient.stdoutNoise.length, 0, "mcp-bridge stdout must contain zero non-JSON-RPC noise");
    } finally {
      await bridgeClient.close().catch(() => {});
    }
    console.log("[pass] 7h. scripts/mcp-bridge.mjs L2 stdio end-to-end (initialize -> 4 tools -> exo_organ list) verified");

    // 8. Verify zero stdout non-JSON-RPC noise
    assert.equal(client.stdoutNoise.length, 0, `unexpected stdout noise: ${client.stdoutNoise.join(" | ")}`);
    console.log("[pass] 8. stdout strict JSON-RPC cleanliness verified");

    // 9. Graceful close unregisters antigravity shell
    await client.close();
    client = null;
    const afterCaps = daemon.getCapabilities();
    assert.equal(afterCaps.shells?.antigravity, undefined, "antigravity shell should be unregistered on clean exit");
    console.log("[pass] 9. clean shutdown unregistered antigravity host");

    // 10. Cold-start path: empty isolated home without pre-running daemon
    const coldHome = join(tmpRoot, "cold-home");
    const coldWs = join(tmpRoot, "cold-ws");
    mkdirSync(coldHome, { recursive: true });
    mkdirSync(coldWs, { recursive: true });
    const coldEnv = {
      EXOSKELETON_HOME: coldHome,
      EXOSKELETON_WORKSPACE: coldWs,
      EXOSKELETON_RUNTIME_FILE: "",
      EXOSKELETON_REPO_ROOT: "",
      EXOSKELETON_DAEMON_SCRIPT: "",
    };
    const coldClient = new StdioMcpClient(MCP_SERVER_SCRIPT, coldEnv);
    let coldDaemonPid = null;
    try {
      await coldClient.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "cold-test", version: "1.0.0" },
      });
      const coldStatus = await coldClient.request("tools/call", { name: "exo_bus", arguments: { op: "status" } });
      assert.notEqual(coldStatus.isError, true, `cold start failed: ${JSON.stringify(coldStatus)}`);
      assert.equal(coldStatus.structuredContent?.daemon?.online, true);
      coldDaemonPid = coldStatus.structuredContent?.daemon?.pid;
      assert.ok(typeof coldDaemonPid === "number" && coldDaemonPid > 0, "cold-started daemon should report valid pid");
      assert.notEqual(coldDaemonPid, daemon.pid, "cold-started daemon should be isolated from existing daemon");
      assert.equal(coldClient.stdoutNoise.length, 0, "cold-start stdout must stay clean JSON-RPC");
      console.log(`[pass] 10. cold-start auto-launched isolated daemon (pid=${coldDaemonPid}, port=${coldStatus.structuredContent.daemon.port})`);
    } finally {
      await coldClient.close().catch(() => {});
      if (coldDaemonPid) {
        try { process.kill(coldDaemonPid, "SIGTERM"); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, 350));
      }
    }

    console.log("\nALL TESTS PASSED.");
  } finally {
    if (client) await client.close().catch(() => {});
    if (daemon) await daemon.close().catch(() => {});
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
