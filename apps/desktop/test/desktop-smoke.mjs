#!/usr/bin/env node
/**
 * Isolated end-to-end smoke test suite for `apps/desktop/` (`apps/desktop/test/desktop-smoke.mjs`).
 * Strictly uses a temporary `EXOSKELETON_HOME` and never touches user `~/.exoskeleton/` or OS startup items.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REQUIRED_STAGED_CORE_FILES, stageCoreAndRuntime } from "../scripts/stage-core.mjs";
import { createCoreManager } from "../src/core-manager.mjs";
import { renderAppIconPng } from "../src/icons.mjs";
import { createDesktopSettingsStore } from "../src/settings-store.mjs";
import { compareSemver, parseSha256Sums, verifyFileSha256 } from "../src/updater.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(TEST_DIR, "..");

function assertNoForbiddenPaths(rootDir) {
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        assert.notEqual(entry.name, "node_modules", `staged core 不应包含 node_modules: ${full}`);
        assert.notEqual(entry.name, ".git", `staged core 不应包含 .git: ${full}`);
        assert.notEqual(entry.name, ".shots", `staged core 不应包含 .shots: ${full}`);
        stack.push(full);
      } else {
        assert.ok(!/\.test\.[^/]+$/i.test(entry.name), `staged core 不应包含测试文件: ${full}`);
      }
    }
  }
}

async function run() {
  const tempRoot = mkdtempSync(join(tmpdir(), "exo-desktop-smoke-"));
  const tempHome = join(tempRoot, "exo-home");
  const tempWorkspace = join(tempRoot, "workspace");
  let primaryManager = null;
  let secondaryManager = null;

  try {
    console.log("[1/5] 验证 stage-core 精简核心、随包离线教具硬断言、内置 Node 24 与多尺寸图标产物...");
    const staged = stageCoreAndRuntime({ desktopRoot: DESKTOP_ROOT });
    assert.ok(staged.coreFiles > 20, "staged core 文件数量过少");
    assert.ok(existsSync(join(staged.stagedCoreDir, "daemon", "server.mjs")), "缺少 staged daemon/server.mjs");
    for (const relPath of REQUIRED_STAGED_CORE_FILES) {
      const full = join(staged.stagedCoreDir, relPath);
      assert.ok(existsSync(full), `缺少关键核心或随包离线教具文件: ${relPath}`);
      assert.ok(statSync(full).size > 0, `关键核心或随包离线教具文件为空: ${relPath}`);
    }
    assert.ok(existsSync(join(staged.stagedCoreDir, "docs", "demo", "vendor", "react.production.min.js")), "缺少离线 React vendor");
    assert.ok(existsSync(staged.stagedNodePath), "缺少内置 node.exe");
    assert.ok(statSync(staged.stagedNodePath).size > 10 * 1024 * 1024, "内置 node.exe 体积异常");
    assertNoForbiddenPaths(staged.stagedCoreDir);

    // Check PNG signature + dimensions (256x256)
    const pngBuf = readFileSync(staged.icons.iconPng);
    assert.deepEqual([...pngBuf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "icon.png PNG 签名无效");
    assert.equal(pngBuf.readUInt32BE(16), 256, "icon.png 宽度应为 256");
    assert.equal(pngBuf.readUInt32BE(20), 256, "icon.png 高度应为 256");

    // Check Windows multi-size ICO header (4 images: 256/64/32/16)
    const icoBuf = readFileSync(staged.icons.iconIco);
    assert.equal(icoBuf.readUInt16LE(0), 0, "icon.ico reserved 应为 0");
    assert.equal(icoBuf.readUInt16LE(2), 1, "icon.ico type 应为 1");
    assert.equal(icoBuf.readUInt16LE(4), 4, "icon.ico 应包含 4 种尺寸");

    // Check 4-state tray icons render cleanly
    for (const status of ["idle", "busy", "pending", "stopped"]) {
      const trayPng = renderAppIconPng(32, { status });
      assert.deepEqual([...trayPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `托盘图标 ${status} 无效`);
    }

    // Check .gitignore protects build artifacts
    const gi = readFileSync(staged.gitignorePath, "utf8");
    for (const entry of ["node_modules/", "dist/", ".staged/", "*.exe", "*.zip"]) {
      assert.ok(gi.includes(entry), `.gitignore 缺少关键忽略项: ${entry}`);
    }
    console.log(
      `    通过：${staged.coreFiles} 个核心文件（${REQUIRED_STAGED_CORE_FILES.length} 项核心与离线教具硬断言全通），内置 Node v${staged.nodeVersion}，4 尺寸 ICO 已就绪`,
    );

    console.log("[2/5] 验证隔离模式下用内置 Node 24 + staged 核心冷启动...");
    primaryManager = createCoreManager({
      isolated: true,
      homeDir: tempHome,
      workspaceDir: tempWorkspace,
      nodeBinary: staged.stagedNodePath,
      daemonScript: join(staged.stagedCoreDir, "daemon", "server.mjs"),
      desktopVersion: "0.7.0",
      startTimeoutMs: 20_000,
    });
    assert.equal(primaryManager.isIsolated, true, "必须处于隔离模式");
    const started = await primaryManager.ensureCoreStarted();
    assert.equal(started.ok, true);
    assert.equal(started.reused, false, "首次应为冷启动托管核心");
    assert.equal(started.managed, true);
    assert.ok(started.origin.startsWith("http://127.0.0.1:"), `异常核心地址: ${started.origin}`);
    console.log(`    通过：托管核心在线 ${started.origin} (pid=${started.pid}, version=${started.version})`);

    console.log("[3/5] 核对核心接口（/health、mobile/status、safety/status、pair-uri、主页与离线 React）...");
    const health = await primaryManager.fetchCoreJson("/health");
    assert.equal(health.ok, true);
    assert.equal(health.data.ok, true);

    const mobStatus = await primaryManager.fetchCoreJson("/api/exoskeleton/mobile/status");
    assert.equal(mobStatus.ok, true);
    assert.equal(mobStatus.data.ok, true);
    assert.ok(Array.isArray(mobStatus.data.questions), "mobile/status 缺少 questions 数组");

    const safetyStatus = await primaryManager.fetchCoreJson("/api/exoskeleton/safety/status");
    assert.equal(safetyStatus.ok, true);
    assert.equal(safetyStatus.data.ok, true);
    assert.equal(typeof safetyStatus.data.halted, "boolean", "safety/status 缺少 halted 字段");

    const pairRes = await primaryManager.fetchCoreJson("/api/workbench-v2/mobile/pair-uri");
    assert.equal(pairRes.ok, true);
    assert.equal(pairRes.data.ok, true);
    assert.ok(typeof pairRes.data.pairUri === "string" && pairRes.data.pairUri.startsWith("exo://pair"), "pairUri 格式异常");

    const homeRes = await fetch(`${started.origin}/`);
    assert.equal(homeRes.status, 200, "主窗口首页应返回 200");
    const vendorRes = await fetch(`${started.origin}/vendor/react.production.min.js`);
    assert.equal(vendorRes.status, 200, "离线 React vendor 应返回 200");

    const kitsRes = await primaryManager.fetchCoreJson("/api/exoskeleton/desktop/kits");
    assert.equal(kitsRes.ok, true, "离线教具目录接口应返回 200");
    assert.equal(kitsRes.data.ok, true);
    const acadKit = (kitsRes.data.kits || []).find((k) => k.id === "academic-writing-kit");
    const acouKit = (kitsRes.data.kits || []).find((k) => k.id === "acoustic-tuning-kit");
    assert.ok(acadKit && Array.isArray(acadKit.docs) && acadKit.docs.length === 5, "随包应含 5 篇论文去 AI 味教具文档");
    assert.ok(acouKit && Array.isArray(acouKit.docs) && acouKit.docs.length >= 2, "随包应含音场循环调校教具");

    const slopRes = await primaryManager.fetchCoreJson("/api/exoskeleton/desktop/kits/check-slop", {
      method: "POST",
      body: {
        genre: "prose",
        text: "综上所述，本研究旨在深度赋能并全方位探索新机制。首先，值得注意的是，该方法具有里程碑式的显著优势！",
      },
    });
    assert.equal(slopRes.ok, true, "离线去 AI 味检测接口应返回 200");
    assert.equal(slopRes.data.ok, true);
    assert.ok((slopRes.data.result?.metrics?.issueCount || 0) > 0, "离线体检应检出真实 AI 套话命中");

    console.log("    通过：全部 8 项核心接口、离线教具目录、离线去 AI 味体检与静态资源验证通过");

    console.log("[4/5] 验证第二个实例自动复用活体核心且关闭时不误杀...");
    secondaryManager = createCoreManager({
      isolated: true,
      homeDir: tempHome,
      desktopVersion: "0.7.0",
    });
    const reused = await secondaryManager.ensureCoreStarted();
    assert.equal(reused.reused, true, "第二个实例必须直接复用已有核心");
    assert.equal(reused.pid, started.pid, "复用核心 PID 必须一致");
    assert.equal(reused.via, "single-instance-gate", "应优先通过 OS 单实例内核门禁探活复用");
    const stopReuseRes = await secondaryManager.stopManagedCore();
    assert.equal(stopReuseRes.stopped, false, "复用核心退出时绝不能杀外部进程");

    const stillAlive = await primaryManager.fetchCoreJson("/health");
    assert.equal(stillAlive.ok, true, "原核心应继续存活");
    console.log("    通过：活体复用与安全退出保护正常");

    console.log("[5/5] 验证桌面配置隔离读写、更新校验算法与 Electron 实壳冒烟启动...");
    const store = createDesktopSettingsStore(tempHome);
    assert.equal(store.get().shortcut, "Alt+Space");
    store.update({ edgeTabVisible: false, edgeTabYRatio: 0.35, shortcut: "Ctrl+Shift+E" });
    assert.equal(store.reload().edgeTabVisible, false);
    assert.equal(store.reload().shortcut, "Ctrl+Shift+E");
    store.update({ edgeTabVisible: true, shortcut: "Alt+Space" });

    assert.equal(compareSemver("0.7.1", "0.7.0"), 1);
    assert.equal(compareSemver("0.7.0", "0.7.0"), 0);
    assert.equal(compareSemver("0.6.9", "0.7.0"), -1);

    const sampleFile = join(tempRoot, "sample.bin");
    writeFileSync(sampleFile, "exoskeleton-desktop-checksum-test", "utf8");
    const shaMap = parseSha256Sums("27f7553059445256f89f86724720675376646816684735975920238289137882  Exoskeleton-Setup-0.7.1.exe\n");
    assert.equal(shaMap.get("Exoskeleton-Setup-0.7.1.exe"), "27f7553059445256f89f86724720675376646816684735975920238289137882");
    const badCheck = verifyFileSha256(sampleFile, "0".repeat(64));
    assert.equal(badCheck.ok, false);
    const goodCheck = verifyFileSha256(sampleFile, badCheck.actual);
    assert.equal(goodCheck.ok, true);

    // Live Electron shell smoke run (reusing the isolated temp core!)
    const electronBin = join(DESKTOP_ROOT, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
    if (existsSync(electronBin)) {
      const smokeOutPath = join(tempRoot, "electron-smoke.json");
      const smokeRun = spawnSync(electronBin, [".", "--isolated", "--smoke"], {
        cwd: DESKTOP_ROOT,
        env: {
          ...process.env,
          EXOSKELETON_HOME: tempHome,
          EXO_DESKTOP_SMOKE: "1",
          EXO_DESKTOP_SMOKE_OUT: smokeOutPath,
        },
        encoding: "utf8",
        timeout: 25_000,
        windowsHide: true,
      });
      const combined = `${smokeRun.stdout || ""}\n${smokeRun.stderr || ""}`;
      assert.equal(smokeRun.status, 0, `Electron 实壳冒烟失败 (exit=${smokeRun.status}):\n${combined}`);
      assert.ok(existsSync(smokeOutPath), `未生成 Electron 冒烟结果文件:\n${combined}`);
      const summary = JSON.parse(readFileSync(smokeOutPath, "utf8"));
      assert.equal(summary.ok, true, `Electron 冒烟摘要异常: ${JSON.stringify(summary)}`);
      assert.equal(summary.isolated, true);
      assert.equal(summary.coreReused, true, "Electron 壳应成功复用隔离测试核心");
      assert.equal(summary.bridgeOk, true, "preload __EXO_DESKTOP__ 桥未正确注入");
      assert.equal(summary.edgeBridgeOk, true, "edge-tab preload __EXO_EDGE_TAB__ 桥未正确注入");
      assert.equal(summary.trayCreated, true, "系统托盘未创建");
      assert.equal(summary.edgeTabCreated, true, "贴边小标签窗口未创建");
      console.log(
        `    通过：Electron v${summary.electronVersion} 实壳启动、复用核心、托盘、贴边标签与 __EXO_DESKTOP__ (${summary.bridgeKeysCount} 项接口) 全部验证通过`,
      );
    } else {
      console.log("    跳过 Electron 实壳冒烟（未检测到 electron 二进制）");
    }

    console.log("[desktop-smoke] 全部验收项通过。");
  } finally {
    if (secondaryManager) await secondaryManager.stopManagedCore().catch(() => {});
    if (primaryManager) await primaryManager.stopManagedCore().catch(() => {});
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("[desktop-smoke] 失败:", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
