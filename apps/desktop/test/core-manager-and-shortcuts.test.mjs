#!/usr/bin/env node
/**
 * Focused tests for:
 *  1. `apps/desktop/src/core-manager.mjs`:
 *     - Reusing an active live daemon recorded in `runtime.json` (even in packaged mode,
 *       never spawning a stale `.staged/core` copy).
 *     - Switching seamlessly when `runtime.json` moves to a newer live daemon origin/buildId.
 *     - Preferring bundled `resources/core` in packaged mode by default (never hijacked by external
 *       `repo-root.txt`), only switching to external source checkout when `EXO_DESKTOP_DEV_CORE_DIR`
 *       is explicitly configured.
 *     - Enforcing real `versionCompatible` / protocol checks (rejecting missing/0.0.0/older/major-mismatch).
 *     - Automatically retrying `fetchCoreJson` with backoff when a fixed port restarts on the same origin.
 *  2. `apps/desktop/scripts/install-shortcuts.mjs`:
 *     - `--dry-run` plans both Desktop and Start Menu 「外骨骼.lnk」 without writing files.
 *     - Real install mode creates valid Windows `.lnk` shortcuts in isolated temp directories,
 *       preserves unrelated existing files, and is idempotent on rerun.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createCoreManager,
  evaluateCoreVersionCompatibility,
  readDevCoreConfig,
  readLiveRuntimeInfo,
  resolveCorePaths,
  resolveRequestedCorePort,
} from "../src/core-manager.mjs";
import { installShortcuts, planShortcuts, readShortcutInfo } from "../scripts/install-shortcuts.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(TEST_DIR, "..");
const REPO_ROOT = resolve(DESKTOP_ROOT, "..", "..");
const INSTALL_SCRIPT = join(DESKTOP_ROOT, "scripts", "install-shortcuts.mjs");

async function startMockHealthServer(buildId, opts = {}) {
  let port = Number(opts.port) || 0;
  let origin = "";
  const version = opts.version !== undefined ? opts.version : "0.7.5";
  const protocolVersion = opts.protocolVersion !== undefined ? opts.protocolVersion : "";
  const srv = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          version,
          ...(protocolVersion ? { protocolVersion } : {}),
          uiBuildId: buildId,
          port,
          origin,
          uiUrl: `${origin}/`,
        }),
      );
      return;
    }
    if (req.url === "/api/ping") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, buildId }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((ok, fail) => {
    srv.once("error", fail);
    srv.listen(port, "127.0.0.1", ok);
  });
  port = srv.address().port;
  origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    port,
    async close() {
      srv.closeAllConnections?.();
      await new Promise((done) => srv.close(done));
    },
  };
}

async function run() {
  const tmpRoot = mkdtempSync(join(tmpdir(), "exo-desktop-live-core-"));
  const fakeHome = join(tmpRoot, "exo-home");
  mkdirSync(fakeHome, { recursive: true });

  const live1 = await startMockHealthServer("build001");
  const live2 = await startMockHealthServer("build002");

  try {
    // 1. Packaged mode still prefers and reuses live daemon in runtime.json (never spawns stale copy)
    const runtimeFile = join(fakeHome, "runtime.json");
    writeFileSync(
      runtimeFile,
      JSON.stringify({ apiBase: `${live1.origin}/api/workbench-v2`, pid: process.pid, uiBuildId: "build001" }),
      "utf8",
    );

    const parsedRt = readLiveRuntimeInfo(runtimeFile);
    assert.equal(parsedRt?.origin, live1.origin, "readLiveRuntimeInfo should derive origin from apiBase");

    const manager = createCoreManager({
      isPackaged: true,
      resourcesPath: join(tmpRoot, "fake-packaged-resources"),
      homeDir: fakeHome,
      runtimeFilePath: runtimeFile,
      isolated: true,
      desktopVersion: "0.7.0",
    });

    const first = await manager.ensureCoreStarted();
    assert.equal(first.ok, true);
    assert.equal(first.reused, true, "must reuse live daemon from runtime.json instead of spawning stale packaged core");
    assert.equal(first.managed, false);
    assert.equal(first.origin, live1.origin);
    assert.equal(first.uiBuildId, "build001");
    assert.equal(first.source, "live-external");

    // 2. When runtime.json updates to a newer live daemon, ensureCoreStarted switches immediately
    writeFileSync(
      runtimeFile,
      JSON.stringify({ origin: live2.origin, pid: process.pid, uiBuildId: "build002" }),
      "utf8",
    );
    const second = await manager.ensureCoreStarted();
    assert.equal(second.origin, live2.origin, "should switch to newly updated live daemon in runtime.json");
    assert.equal(second.uiBuildId, "build002");
    assert.equal(manager.getCoreOrigin(), live2.origin);

    const stopRes = await manager.stopManagedCore();
    assert.equal(stopRes.stopped, false, "must never kill reused external live core");
    console.log("[pass] 1. core-manager reuses live runtime.json daemon and tracks live restarts");

    // 3. Packaged mode MUST prefer bundled resources/core by default (never hijacked by repo-root.txt);
    //    only explicit EXO_DESKTOP_DEV_CORE_DIR switches to external dev checkout.
    const prodHome = join(tmpRoot, "prod-home");
    const fakePackagedRes = join(tmpRoot, "fake-packaged-resources");
    mkdirSync(prodHome, { recursive: true });
    writeFileSync(join(prodHome, "repo-root.txt"), `${REPO_ROOT}\n`, "utf8");
    const packagedDefault = resolveCorePaths({
      isPackaged: true,
      isolated: false,
      resourcesPath: fakePackagedRes,
      exoHome: prodHome,
      env: {},
    });
    assert.equal(packagedDefault.coreSource, "bundled-packaged", "packaged build must default to bundled resources/core even if repo-root.txt exists");
    assert.equal(packagedDefault.daemonScript, join(fakePackagedRes, "core", "daemon", "server.mjs"));

    const packagedDevOverride = resolveCorePaths({
      isPackaged: true,
      isolated: false,
      resourcesPath: fakePackagedRes,
      exoHome: prodHome,
      env: { EXO_DESKTOP_DEV_CORE_DIR: REPO_ROOT },
    });
    assert.equal(packagedDevOverride.coreSource, "dev-override", "explicit EXO_DESKTOP_DEV_CORE_DIR should override packaged core");
    assert.equal(packagedDevOverride.devOverrideVia, "env");
    assert.equal(packagedDevOverride.daemonScript, join(REPO_ROOT, "daemon", "server.mjs"));

    // Persistent developer config (~/.exoskeleton/dev-core.json) binds packaged build to verified source checkout
    const devCfgHome = join(tmpRoot, "dev-cfg-home");
    mkdirSync(devCfgHome, { recursive: true });
    assert.equal(readDevCoreConfig(devCfgHome), null, "missing dev-core.json must return null");

    writeFileSync(
      join(devCfgHome, "dev-core.json"),
      JSON.stringify({ enabled: true, coreDir: REPO_ROOT }),
      "utf8",
    );
    const parsedDevCfg = readDevCoreConfig(devCfgHome);
    assert.equal(parsedDevCfg?.valid, true);
    assert.equal(parsedDevCfg?.daemonScript, join(REPO_ROOT, "daemon", "server.mjs"));

    const packagedDevJson = resolveCorePaths({
      isPackaged: true,
      isolated: false,
      resourcesPath: fakePackagedRes,
      exoHome: devCfgHome,
      env: {},
    });
    assert.equal(packagedDevJson.coreSource, "dev-override", "verified dev-core.json should bind packaged build to local dev source");
    assert.equal(packagedDevJson.devOverrideVia, "dev-core.json");
    assert.equal(packagedDevJson.daemonScript, join(REPO_ROOT, "daemon", "server.mjs"));

    // EXO_DESKTOP_DEV_CORE_DIR env takes precedence over dev-core.json
    const altSourceRoot = join(tmpRoot, "alt-source-core");
    mkdirSync(join(altSourceRoot, "daemon"), { recursive: true });
    writeFileSync(join(altSourceRoot, "daemon", "server.mjs"), "// alt dev server\n", "utf8");
    const envWins = resolveCorePaths({
      isPackaged: true,
      isolated: false,
      resourcesPath: fakePackagedRes,
      exoHome: devCfgHome,
      env: { EXO_DESKTOP_DEV_CORE_DIR: altSourceRoot },
    });
    assert.equal(envWins.coreSource, "dev-override");
    assert.equal(envWins.devOverrideVia, "env", "EXO_DESKTOP_DEV_CORE_DIR env must take precedence over dev-core.json");
    assert.equal(envWins.daemonScript, join(altSourceRoot, "daemon", "server.mjs"));

    // Isolated mode must NEVER honor dev-core.json or EXO_DESKTOP_DEV_CORE_DIR
    const isolatedPackaged = resolveCorePaths({
      isPackaged: true,
      isolated: true,
      resourcesPath: fakePackagedRes,
      exoHome: devCfgHome,
      env: { EXO_DESKTOP_DEV_CORE_DIR: REPO_ROOT },
    });
    assert.equal(isolatedPackaged.coreSource, "bundled-packaged", "isolated mode must ignore external dev-core overrides");
    assert.equal(isolatedPackaged.daemonScript, join(fakePackagedRes, "core", "daemon", "server.mjs"));

    // Disabled / invalid / non-existent dev-core.json cleanly falls back to bundled resources/core
    writeFileSync(join(devCfgHome, "dev-core.json"), JSON.stringify({ enabled: false, coreDir: REPO_ROOT }), "utf8");
    assert.equal(
      resolveCorePaths({ isPackaged: true, isolated: false, resourcesPath: fakePackagedRes, exoHome: devCfgHome, env: {} }).coreSource,
      "bundled-packaged",
      "disabled dev-core.json must fall back to bundled core",
    );
    writeFileSync(join(devCfgHome, "dev-core.json"), JSON.stringify({ enabled: true, coreDir: join(tmpRoot, "no-such-dir") }), "utf8");
    assert.equal(
      resolveCorePaths({ isPackaged: true, isolated: false, resourcesPath: fakePackagedRes, exoHome: devCfgHome, env: {} }).coreSource,
      "bundled-packaged",
      "invalid coreDir without daemon/server.mjs must fall back to bundled core",
    );
    writeFileSync(join(devCfgHome, "dev-core.json"), "{ broken-json", "utf8");
    assert.equal(
      resolveCorePaths({ isPackaged: true, isolated: false, resourcesPath: fakePackagedRes, exoHome: devCfgHome, env: {} }).coreSource,
      "bundled-packaged",
      "malformed dev-core.json must fall back to bundled core without throwing",
    );

    const devPaths = resolveCorePaths({
      isPackaged: false,
      isolated: false,
      resourcesPath: fakePackagedRes,
      exoHome: prodHome,
      env: {},
    });
    assert.equal(devPaths.coreSource, "live-repo", "unpacked dev mode should continue to prefer live source repo");
    assert.equal(devPaths.daemonScript, join(REPO_ROOT, "daemon", "server.mjs"));

    assert.equal(resolveRequestedCorePort({}, {}, false), null, "production cold-start must omit --port 0 so daemon binds fixed 18956");
    assert.equal(resolveRequestedCorePort({}, {}, true), 0, "isolated test mode should keep ephemeral port 0");
    assert.equal(resolveRequestedCorePort({ port: 19999 }, {}, false), 19999, "explicit options.port should win");
    assert.equal(resolveRequestedCorePort({}, { EXOSKELETON_PORT: "18999" }, false), 18999, "EXOSKELETON_PORT env should win");
    console.log("[pass] 2. packaged resources/core precedence, EXO_DESKTOP_DEV_CORE_DIR override, and fixed-18956 port resolution verified");

    // 3b. Real versionCompatible & protocol gate (never silently returns true)
    assert.equal(evaluateCoreVersionCompatibility("0.8.0", "0.8.0").compatible, true);
    assert.equal(evaluateCoreVersionCompatibility("0.8.5", "0.7.0").compatible, true);
    assert.equal(evaluateCoreVersionCompatibility("0.0.0", "0.7.0").compatible, false, "0.0.0 must be rejected");
    assert.equal(evaluateCoreVersionCompatibility("", "0.7.0").compatible, false, "empty version must be rejected");
    assert.equal(evaluateCoreVersionCompatibility("not-semver", "0.7.0").compatible, false, "invalid semver must be rejected");
    assert.equal(evaluateCoreVersionCompatibility("0.6.9", "0.7.0").compatible, false, "older minor version must be rejected");
    assert.equal(evaluateCoreVersionCompatibility("1.0.0", "0.8.0").compatible, false, "major mismatch must be rejected");
    assert.equal(
      evaluateCoreVersionCompatibility("0.8.0", "0.8.0", { coreProtocolVersion: "1", expectedProtocolVersion: "2" }).compatible,
      false,
      "protocol mismatch must be rejected",
    );

    const badVerSrv = await startMockHealthServer("bad-ver", { version: "0.0.0" });
    try {
      const badRt = join(fakeHome, "runtime-bad-ver.json");
      writeFileSync(badRt, JSON.stringify({ origin: badVerSrv.origin, pid: process.pid }), "utf8");
      const strictMgr = createCoreManager({
        isPackaged: true,
        resourcesPath: fakePackagedRes,
        homeDir: fakeHome,
        runtimeFilePath: badRt,
        isolated: true,
        desktopVersion: "0.8.0",
      });
      await assert.rejects(
        () => strictMgr.ensureCoreStarted(),
        (err) => err?.code === "EXO_CORE_VERSION_INCOMPATIBLE" && err?.reason === "invalid_or_missing_version",
        "ensureCoreStarted must reject incompatible 0.0.0 core instead of silently reusing it",
      );
    } finally {
      await badVerSrv.close().catch(() => {});
    }
    console.log("[pass] 2b. real versionCompatible & protocol compatibility gate verified");

    // 3c. Fixed-port restart window: fetchCoreJson retries with backoff even when restarted on the EXACT same port
    let restartedSamePortSrv = null;
    try {
      const fixedPort = live2.port;
      const fixedOrigin = live2.origin;
      // Confirm initial request works on live2
      const beforeRestart = await manager.fetchCoreJson("/api/ping");
      assert.equal(beforeRestart.ok, true);
      assert.equal(beforeRestart.data?.buildId, "build002");

      // Simulate daemon restart on the exact same port: close live2, bring up new server on fixedPort after 90ms
      await live2.close();
      const restartPromise = (async () => {
        await new Promise((r) => setTimeout(r, 90));
        restartedSamePortSrv = await startMockHealthServer("build003-restarted", { port: fixedPort });
      })();

      const afterRestart = await manager.fetchCoreJson("/api/ping", {
        retries: 4,
        retryDelaysMs: [60, 100, 140, 180],
      });
      await restartPromise;
      assert.equal(afterRestart.ok, true, "fetchCoreJson must recover across fixed-port restart on same origin");
      assert.equal(afterRestart.data?.buildId, "build003-restarted");
      assert.equal(manager.getCoreOrigin(), fixedOrigin);
    } finally {
      if (restartedSamePortSrv) await restartedSamePortSrv.close().catch(() => {});
    }
    console.log("[pass] 2c. fixed-port same-origin restart backoff retry in fetchCoreJson verified");

    // 4. install-shortcuts.mjs --dry-run does not touch disk
    const fakeDesktop = join(tmpRoot, "Desktop");
    const fakeStartMenu = join(tmpRoot, "Programs");
    mkdirSync(fakeDesktop, { recursive: true });
    mkdirSync(fakeStartMenu, { recursive: true });
    const bystanderFile = join(fakeDesktop, "keep-me.txt");
    writeFileSync(bystanderFile, "untouched-content", "utf8");

    const dryCli = execFileSync(
      process.execPath,
      [
        INSTALL_SCRIPT,
        "--dry-run",
        "--json",
        "--desktop-dir", fakeDesktop,
        "--start-menu-dir", fakeStartMenu,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const dryPlan = JSON.parse(dryCli);
    assert.equal(dryPlan.ok, true);
    assert.equal(dryPlan.dryRun, true);
    assert.equal(dryPlan.applied, false);
    assert.equal(dryPlan.entries.length, 2);
    assert.equal(existsSync(join(fakeDesktop, "外骨骼.lnk")), false, "--dry-run must not create desktop .lnk");
    assert.equal(existsSync(join(fakeStartMenu, "外骨骼.lnk")), false, "--dry-run must not create start menu .lnk");
    console.log(`[pass] 3. install-shortcuts.mjs --dry-run planned 2 shortcuts cleanly (target=${dryPlan.target.kind})`);

    // 5. Real installation mode on Windows: create real .lnk files, verify via WScript.Shell, and re-run idempotently
    if (process.platform === "win32") {
      const firstInstall = installShortcuts({
        dryRun: false,
        desktopDir: fakeDesktop,
        startMenuDir: fakeStartMenu,
        queryOsFolders: false,
      });
      assert.equal(firstInstall.applied, true);
      assert.deepEqual(firstInstall.results.map((r) => r.status), ["created", "created"]);

      const desktopLnk = join(fakeDesktop, "外骨骼.lnk");
      const startLnk = join(fakeStartMenu, "外骨骼.lnk");
      assert.ok(existsSync(desktopLnk) && statSync(desktopLnk).size > 100, "desktop 外骨骼.lnk must exist and be non-empty");
      assert.ok(existsSync(startLnk) && statSync(startLnk).size > 100, "start menu 外骨骼.lnk must exist and be non-empty");

      const readBack = readShortcutInfo(desktopLnk);
      assert.ok(readBack, "should read back Windows .lnk metadata");
      assert.equal(readBack.targetPath.toLowerCase(), firstInstall.target.targetPath.toLowerCase());
      assert.ok(readBack.iconLocation.toLowerCase().includes("icon.ico") || readBack.iconLocation.toLowerCase().includes(".exe"));

      // Idempotent second run updates cleanly and leaves unrelated files untouched
      const secondInstall = installShortcuts({
        dryRun: false,
        desktopDir: fakeDesktop,
        startMenuDir: fakeStartMenu,
        queryOsFolders: false,
      });
      assert.deepEqual(secondInstall.results.map((r) => r.status), ["updated", "updated"]);
      assert.equal(readFileSync(bystanderFile, "utf8"), "untouched-content", "must never disturb unrelated existing files");
      console.log("[pass] 4. real Windows .lnk creation, metadata verification, and idempotency passed");
    } else {
      const p = planShortcuts({ desktopDir: fakeDesktop, startMenuDir: fakeStartMenu, dryRun: true });
      assert.equal(p.entries.length, 2);
      console.log("[pass] 4. non-Windows shortcut planning verified");
    }

    console.log("\nALL CORE-MANAGER & SHORTCUTS TESTS PASSED.");
  } finally {
    await live1.close().catch(() => {});
    await live2.close().catch(() => {});
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
