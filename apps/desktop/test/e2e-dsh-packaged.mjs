#!/usr/bin/env node
/**
 * Packaged Windows real-Electron 4-act black-box E2E harness (`apps/desktop/test/e2e-dsh-packaged.mjs`).
 *
 * Launches the actual packaged executable inside `apps/desktop/dist/win-unpacked/` with 100% isolated
 * temporary `USERPROFILE` / `HOME` / `APPDATA` / `LOCALAPPDATA` / `EXOSKELETON_HOME` directories,
 * never touching real `~/.dsh/`, `~/.exoskeleton/`, or `~/.gemini/`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(TEST_DIR, "..");
const WIN_UNPACKED = join(DESKTOP_ROOT, "dist", "win-unpacked");

function findPackagedExe() {
  if (!existsSync(WIN_UNPACKED)) {
    throw new Error(`未找到解包成品目录：${WIN_UNPACKED}`);
  }
  const preferred = ["外骨骼.exe", "Exoskeleton.exe"];
  for (const name of preferred) {
    const p = join(WIN_UNPACKED, name);
    if (existsSync(p)) return p;
  }
  const exe = readdirSync(WIN_UNPACKED).find((n) => n.toLowerCase().endsWith(".exe") && !n.toLowerCase().includes("uninstall"));
  if (!exe) throw new Error(`在 ${WIN_UNPACKED} 中未找到成品可执行文件`);
  return join(WIN_UNPACKED, exe);
}

function buildIsolatedEnv(fakeHome, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    const low = k.toLowerCase();
    if (
      low === "userprofile"
      || low === "home"
      || low === "appdata"
      || low === "localappdata"
      || low === "homedrive"
      || low === "homepath"
      || low === "dsh_home"
      || low === "exoskeleton_home"
      || low === "exoskeleton_runtime_file"
      || low === "exo_desktop_smoke"
      || low === "exo_desktop_capture_dir"
      || low === "exo_desktop_e2e_scenario"
      || low === "electron_run_as_node"
    ) {
      continue;
    }
    env[k] = v;
  }
  const appData = join(fakeHome, "AppData", "Roaming");
  const localAppData = join(fakeHome, "AppData", "Local");
  const exoHome = join(fakeHome, ".exoskeleton");
  mkdirSync(appData, { recursive: true });
  mkdirSync(localAppData, { recursive: true });
  mkdirSync(exoHome, { recursive: true });

  env.USERPROFILE = fakeHome;
  env.HOME = fakeHome;
  env.APPDATA = appData;
  env.LOCALAPPDATA = localAppData;
  env.EXOSKELETON_HOME = exoHome;
  env.EXOSKELETON_RUNTIME_FILE = join(exoHome, "runtime.json");
  if (process.platform === "win32" && /^[A-Za-z]:/.test(fakeHome)) {
    env.HOMEDRIVE = fakeHome.slice(0, 2);
    env.HOMEPATH = fakeHome.slice(2) || "\\";
  }
  return { ...env, ...extra };
}

function assertPackagedRuntime(report) {
  const expectedNode = resolve(join(WIN_UNPACKED, "resources", "runtime", "node.exe")).toLowerCase();
  const expectedDaemon = resolve(join(WIN_UNPACKED, "resources", "core", "daemon", "server.mjs")).toLowerCase();
  assert.equal(report.isPackaged, true, "必须在打包态 (app.isPackaged=true) 运行");
  assert.equal(report.isolated, true, "必须在隔离模式运行");
  assert.equal(report.coreReused, false, "必须冷启动成品随包核心而非复用宿主机核心");
  assert.equal(resolve(report.coreNodeBinary).toLowerCase(), expectedNode, `核心必须由随包 node.exe 启动，实际: ${report.coreNodeBinary}`);
  assert.equal(resolve(report.coreDaemonScript).toLowerCase(), expectedDaemon, `核心必须使用随包 resources/core/daemon/server.mjs，实际: ${report.coreDaemonScript}`);
}

function runScenario({ exePath, scenario, fakeHome, shotsDir, reportFile }) {
  console.log(`\n[E2E] 启动成品 Electron (${scenario}) -> ${exePath}`);
  console.log(`[E2E] 隔离 FAKE_HOME = ${fakeHome}`);
  const env = buildIsolatedEnv(fakeHome, {
    EXO_DESKTOP_E2E_SCENARIO: scenario,
    EXO_DESKTOP_CAPTURE_DIR: shotsDir,
    EXO_E2E_FAKE_HOME: fakeHome,
    EXO_E2E_REPORT_FILE: reportFile,
  });

  const res = spawnSync(exePath, ["--isolated"], {
    cwd: WIN_UNPACKED,
    env,
    encoding: "utf8",
    timeout: 90_000,
    windowsHide: true,
  });

  const combined = `${res.stdout || ""}\n${res.stderr || ""}`;
  assert.ok(existsSync(reportFile), `未生成 E2E 报告文件 (${reportFile})，exit=${res.status}:\n${combined}`);
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  if (!report.ok || res.status !== 0) {
    throw new Error(`场景 ${scenario} 失败 (exit=${res.status}):\n${JSON.stringify(report, null, 2)}\n输出:\n${combined}`);
  }
  assertPackagedRuntime(report);
  assert.equal(report.consoleErrors.length, 0, `${scenario} 存在 console error`);
  assert.equal(report.pageErrors.length, 0, `${scenario} 存在 page error`);
  assert.equal(report.preloadErrors.length, 0, `${scenario} 存在 preload error`);
  assert.equal(report.crashes.length, 0, `${scenario} 存在渲染进程崩溃`);

  for (const shot of report.shots) {
    assert.ok(existsSync(shot.path), `缺少截图: ${shot.path}`);
    assert.ok(statSync(shot.path).size > 5000, `截图体积过小: ${shot.path}`);
  }
  console.log(`[E2E] 场景 ${scenario} 全部 ${report.assertions.length} 项断言通过，生成 ${report.shots.length} 张截图。`);
  return report;
}

function safeRemoveTempDir(rootDir) {
  if (!rootDir || !existsSync(rootDir)) return;
  const junctionCandidate = join(rootDir, ".dsh", "profiles", "desktop", "node_modules", "dsh-exoskeleton");
  try {
    if (existsSync(junctionCandidate) || lstatSync(junctionCandidate).isSymbolicLink()) {
      try { unlinkSync(junctionCandidate); } catch {}
      try { rmdirSync(junctionCandidate); } catch {}
    }
  } catch {
    // ignore
  }
  try {
    rmSync(rootDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch {
    // best-effort fallback on delayed Windows handle release
  }
}

function main() {
  const shotsDir = resolve(process.env.EXO_E2E_SHOTS_DIR || join(DESKTOP_ROOT, ".e2e-shots"));
  mkdirSync(shotsDir, { recursive: true });
  const exePath = findPackagedExe();
  console.log(`[E2E] 使用解包成品可执行文件：${exePath}`);
  console.log(`[E2E] 截图保存目录：${shotsDir}`);

  const tempRootA = mkdtempSync(join(tmpdir(), "exo-e2e-dsh-"));
  const tempRootB = mkdtempSync(join(tmpdir(), "exo-e2e-empty-"));
  const reportFileA = join(shotsDir, "e2e-report-scene-a.json");
  const reportFileB = join(shotsDir, "e2e-report-scene-b.json");

  try {
    // 场景 A：构造模拟已装 DSH 却未装外骨骼的同门电脑 + 假旧残留 config.json
    const dshProfileDir = join(tempRootA, ".dsh", "profiles", "desktop");
    mkdirSync(join(dshProfileDir, "node_modules"), { recursive: true });
    writeFileSync(
      join(dshProfileDir, "package.json"),
      `${JSON.stringify(
        {
          name: "dsh-desktop-profile",
          private: true,
          dependencies: {
            "@deepseek-ai/dsh-base": "1.0.0",
          },
          dsh: {
            profile: {
              bundles: ["@deepseek-ai/dsh-base"],
            },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const legacyDir = join(tempRootA, ".dsh", "workbench-v2");
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(
      join(legacyDir, "config.json"),
      `${JSON.stringify({ legacy: true, installed: true, note: "stale artifact for anti-false-positive check" }, null, 2)}\n`,
      "utf8",
    );

    const reportA = runScenario({
      exePath,
      scenario: "dsh-3act",
      fakeHome: tempRootA,
      shotsDir,
      reportFile: reportFileA,
    });

    // 场景 B：完全空目录，无 .dsh 与 .gemini
    const reportB = runScenario({
      exePath,
      scenario: "empty-machine",
      fakeHome: tempRootB,
      shotsDir,
      reportFile: reportFileB,
    });

    const summary = {
      ok: true,
      executedAt: new Date().toISOString(),
      packagedExe: exePath,
      shotsDir,
      sceneA: {
        assertionsCount: reportA.assertions.length,
        shots: reportA.shots,
        details: reportA.details,
      },
      sceneB: {
        assertionsCount: reportB.assertions.length,
        shots: reportB.shots,
        details: reportB.details,
      },
    };
    const summaryPath = join(shotsDir, "e2e-summary.json");
    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    console.log(`\n[E2E] 全部 4 幕黑盒验收通过！汇总报告：${summaryPath}`);
  } finally {
    safeRemoveTempDir(tempRootA);
    safeRemoveTempDir(tempRootB);
  }
}

try {
  main();
} catch (err) {
  console.error("[E2E] 验收失败:", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
}
