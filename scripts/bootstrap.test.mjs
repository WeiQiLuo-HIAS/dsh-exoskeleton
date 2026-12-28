import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ANTIGRAVITY_REQUIRED_FILES } from "../daemon/ai-discovery-routes.mjs";
import { startExoskeletonDaemon } from "../daemon/server.mjs";
import { formatBootstrapReport, parseBootstrapArgs, runBootstrap } from "./bootstrap.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BOOTSTRAP_SCRIPT = join(REPO_ROOT, "scripts", "bootstrap.mjs");

const tempDirs = [];
const liveDaemons = [];
const spawnedPids = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (spawnedPids.length > 0) {
    const pid = spawnedPids.pop();
    if (pid && Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, "SIGTERM"); } catch { /* already exited */ }
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch { /* ignore */ }
  }
});

describe("scripts/bootstrap.mjs — source-clone zero-install self-heal", () => {
  it("installs full Antigravity plugin (excluding test/ui-src) + Codex config + repo-root.txt in an isolated temp home", async () => {
    const root = makeTempDir("exo-boot-full-");
    const fakeHome = join(root, "home");
    const fakeAppData = join(root, "appdata");
    const fakeLocalAppData = join(root, "localappdata");
    const exoHome = join(root, "exo");

    mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });
    mkdirSync(join(fakeHome, ".codex"), { recursive: true });
    const codexTomlPath = join(fakeHome, ".codex", "config.toml");
    const origCodexToml = 'model = "gpt-5"\n';
    writeFileSync(codexTomlPath, origCodexToml, "utf8");

    // 1. Read-only --check makes zero modifications
    const checkRes = await runBootstrap({
      checkOnly: true,
      pkgRoot: REPO_ROOT,
      exoHome,
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      localAppDataDir: fakeLocalAppData,
      env: { CODEX_HOME: join(fakeHome, ".codex") },
    });
    expect(checkRes.ok).toBe(true);
    expect(checkRes.checkOnly).toBe(true);
    expect(existsSync(join(exoHome, "repo-root.txt"))).toBe(false);
    expect(existsSync(join(fakeHome, ".gemini", "config", "plugins", "exoskeleton-shell"))).toBe(false);
    expect(readFileSync(codexTomlPath, "utf8")).toBe(origCodexToml);
    expect(checkRes.actions.find((a) => a.id === "antigravity")?.status).toBe("needs_install");
    expect(checkRes.actions.find((a) => a.id === "codex")?.status).toBe("needs_install");

    // 2. Real bootstrap (noStart) installs full Antigravity plugin, writes repo-root.txt, backs up & wires Codex
    const res = await runBootstrap({
      noStart: true,
      pkgRoot: REPO_ROOT,
      exoHome,
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      localAppDataDir: fakeLocalAppData,
      env: { CODEX_HOME: join(fakeHome, ".codex") },
    });
    expect(res.ok).toBe(true);
    expect(res.repoRootPointerPath).toBe(join(exoHome, "repo-root.txt"));
    expect(readFileSync(join(exoHome, "repo-root.txt"), "utf8").trim()).toBe(REPO_ROOT);

    const agyDir = join(fakeHome, ".gemini", "config", "plugins", "exoskeleton-shell");
    for (const rel of ANTIGRAVITY_REQUIRED_FILES) {
      expect(existsSync(join(agyDir, rel)), `missing required Antigravity plugin file: ${rel}`).toBe(true);
    }
    expect(existsSync(join(agyDir, "test"))).toBe(false);
    expect(existsSync(join(agyDir, "ui-src"))).toBe(false);
    expect(existsSync(join(agyDir, "node_modules"))).toBe(false);
    expect(existsSync(join(agyDir, ".shots"))).toBe(false);

    const agyAction = res.actions.find((a) => a.id === "antigravity");
    expect(agyAction?.status).toBe("installed");
    expect(agyAction?.needsRestart).toBe(true);

    const codexAction = res.actions.find((a) => a.id === "codex");
    expect(codexAction?.status).toBe("installed");
    expect(existsSync(codexAction.backupPath)).toBe(true);
    expect(readFileSync(codexAction.backupPath, "utf8")).toBe(origCodexToml);
    expect(readFileSync(codexTomlPath, "utf8")).toContain("[mcp_servers.exo_codex]");

    // 3. Second run is idempotent (already_installed)
    const second = await runBootstrap({
      noStart: true,
      pkgRoot: REPO_ROOT,
      exoHome,
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      localAppDataDir: fakeLocalAppData,
      env: { CODEX_HOME: join(fakeHome, ".codex") },
    });
    expect(second.ok).toBe(true);
    expect(second.actions.find((a) => a.id === "antigravity")?.status).toBe("already_installed");
    expect(second.actions.find((a) => a.id === "codex")?.status).toBe("already_installed");

    // 4. Self-heal incomplete Antigravity plugin (simulate partial/corrupted install missing hook & sidecar)
    rmSync(join(agyDir, "hooks", "exo-hook.mjs"), { force: true });
    rmSync(join(agyDir, "sidecars", "workbench-ui", "proxy.mjs"), { force: true });

    const checkBroken = await runBootstrap({
      checkOnly: true,
      pkgRoot: REPO_ROOT,
      exoHome,
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      localAppDataDir: fakeLocalAppData,
      env: { CODEX_HOME: join(fakeHome, ".codex") },
    });
    const brokenAgy = checkBroken.actions.find((a) => a.id === "antigravity");
    expect(brokenAgy?.status).toBe("needs_repair");
    expect(brokenAgy?.missingFiles).toEqual(expect.arrayContaining([join("hooks", "exo-hook.mjs"), join("sidecars", "workbench-ui", "proxy.mjs")]));

    const repaired = await runBootstrap({
      noStart: true,
      pkgRoot: REPO_ROOT,
      exoHome,
      homeDir: fakeHome,
      appDataDir: fakeAppData,
      localAppDataDir: fakeLocalAppData,
      env: { CODEX_HOME: join(fakeHome, ".codex") },
    });
    expect(repaired.ok).toBe(true);
    expect(repaired.actions.find((a) => a.id === "antigravity")?.status).toBe("repaired");
    expect(existsSync(join(agyDir, "hooks", "exo-hook.mjs"))).toBe(true);
    expect(existsSync(join(agyDir, "sidecars", "workbench-ui", "proxy.mjs"))).toBe(true);
  });

  it("reuses a live isolated daemon and verifies /health, and supports CLI --json --no-start", async () => {
    const root = makeTempDir("exo-boot-live-");
    const fakeHome = join(root, "home");
    const exoHome = join(root, "exo");
    const wsDir = join(root, "ws");
    mkdirSync(join(fakeHome, ".gemini", "config", "plugins"), { recursive: true });
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      isolated: true,
      homeDir: exoHome,
      runtimeFilePath,
      workspaceDir: wsDir,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
      aiDiscoveryOpts: { homeDir: fakeHome, appDataDir: join(root, "appdata"), localAppDataDir: join(root, "localappdata") },
    });
    liveDaemons.push(daemon);

    const res = await runBootstrap({
      pkgRoot: REPO_ROOT,
      exoHome,
      runtimeFilePath,
      homeDir: fakeHome,
      appDataDir: join(root, "appdata"),
      localAppDataDir: join(root, "localappdata"),
      isolated: true,
    });
    expect(res.ok).toBe(true);
    expect(res.daemon.online).toBe(true);
    expect(res.daemon.reused).toBe(true);
    expect(res.daemon.origin).toBe(daemon.origin);
    expect(res.actions.find((a) => a.id === "antigravity")?.status).toBe("installed");

    const report = formatBootstrapReport(res);
    expect(report).toContain("外骨骼源码一键引导与插件自愈完成");
    expect(report).toContain("Antigravity");
    expect(report).toContain(daemon.origin);

    // Direct CLI execution with isolated paths
    const cliRoot = makeTempDir("exo-boot-cli-");
    const cliHome = join(cliRoot, "home");
    const cliExo = join(cliRoot, "exo");
    mkdirSync(join(cliHome, ".gemini", "antigravity"), { recursive: true });
    const stdout = execFileSync(
      process.execPath,
      [
        BOOTSTRAP_SCRIPT,
        "--no-start",
        "--json",
        "--only", "antigravity",
        "--home-dir", cliHome,
        "--exo-home", cliExo,
        "--app-data-dir", join(cliRoot, "appdata"),
        "--local-app-data-dir", join(cliRoot, "localappdata"),
      ],
      { cwd: REPO_ROOT, encoding: "utf8", windowsHide: true, timeout: 15_000 },
    );
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.actions.find((a) => a.id === "antigravity")?.status, "installed");
    assert.equal(existsSync(join(cliExo, "repo-root.txt")), true);

    const parsedFlags = parseBootstrapArgs(["--check", "--sync", "--only", "antigravity,codex", "--no-start", "--json"]);
    expect(parsedFlags.checkOnly).toBe(true);
    expect(parsedFlags.sync).toBe(true);
    expect(parsedFlags.only).toEqual(["antigravity", "codex"]);
    expect(parsedFlags.noStart).toBe(true);
    expect(parsedFlags.json).toBe(true);
  }, 20_000);
});
