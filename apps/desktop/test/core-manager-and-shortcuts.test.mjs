#!/usr/bin/env node
/**
 * Focused tests for:
 *  1. `apps/desktop/src/core-manager.mjs`:
 *     - Reusing an active live daemon recorded in `runtime.json` (even in packaged mode,
 *       never spawning a stale `.staged/core` copy).
 *     - Switching seamlessly when `runtime.json` moves to a newer live daemon origin/buildId.
 *     - Preferring live repo `daemon/server.mjs` via `repo-root.txt` / `EXOSKELETON_REPO_ROOT`
 *       over stale packaged `.staged/core` when cold-starting in non-isolated mode.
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
import { createCoreManager, readLiveRuntimeInfo, resolveCorePaths, resolveRequestedCorePort } from "../src/core-manager.mjs";
import { installShortcuts, planShortcuts, readShortcutInfo } from "../scripts/install-shortcuts.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(TEST_DIR, "..");
const REPO_ROOT = resolve(DESKTOP_ROOT, "..", "..");
const INSTALL_SCRIPT = join(DESKTOP_ROOT, "scripts", "install-shortcuts.mjs");

async function startMockHealthServer(buildId) {
  let port = 0;
  let origin = "";
  const srv = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          version: "0.7.5",
          uiBuildId: buildId,
          port,
          origin,
          uiUrl: `${origin}/`,
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((ok, fail) => {
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", ok);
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

    // 3. resolveCorePaths in non-isolated packaged mode prefers live repo-root.txt over stale packaged core
    const prodHome = join(tmpRoot, "prod-home");
    mkdirSync(prodHome, { recursive: true });
    writeFileSync(join(prodHome, "repo-root.txt"), `${REPO_ROOT}\n`, "utf8");
    const paths = resolveCorePaths({
      isPackaged: true,
      isolated: false,
      resourcesPath: join(tmpRoot, "fake-packaged-resources"),
      exoHome: prodHome,
      env: {},
    });
    assert.equal(paths.coreSource, "live-repo", "packaged non-isolated cold-start should prefer live source repo");
    assert.equal(paths.daemonScript, join(REPO_ROOT, "daemon", "server.mjs"));
    assert.equal(resolveRequestedCorePort({}, {}, false), null, "production cold-start must omit --port 0 so daemon binds fixed 18956");
    assert.equal(resolveRequestedCorePort({}, {}, true), 0, "isolated test mode should keep ephemeral port 0");
    assert.equal(resolveRequestedCorePort({ port: 19999 }, {}, false), 19999, "explicit options.port should win");
    assert.equal(resolveRequestedCorePort({}, { EXOSKELETON_PORT: "18999" }, false), 18999, "EXOSKELETON_PORT env should win");
    console.log("[pass] 2. resolveCorePaths and fixed-18956 production port resolution verified");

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
