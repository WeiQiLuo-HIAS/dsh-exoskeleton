#!/usr/bin/env node
/**
 * Stage lean core payload + bundled Node 24 runtime + high-contrast monochrome Windows icons
 * for `exoskeleton-desktop` packaging (`apps/desktop/scripts/stage-core.mjs`).
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMultiSizeIco, renderAppIconPng } from "../src/icons.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DESKTOP_ROOT = resolve(SCRIPT_DIR, "..");
export const REPO_ROOT = resolve(DESKTOP_ROOT, "..", "..");

const CORE_STAGE_ENTRIES = [
  "daemon",
  "cortex",
  "organs",
  "core",
  "parts",
  "dist",
  "loader",
  "shells",
  "examples",
  "bin",
  "assets",
  "locale",
  "client",
  "scripts/mcp-bridge.mjs",
  "scripts/exo-team.mjs",
  "scripts/exo-room.mjs",
  "scripts/exo-thought.mjs",
  "scripts/exo-api-observer.mjs",
  "scripts/exo-delivery-qa.mjs",
  "scripts/exo-swarm.mjs",
  "scripts/deploy-swarm-relay.mjs",
  "scripts/swarm-relay-server.mjs",
  "scripts/unified-relay-server.mjs",
  "scripts/project-attachment.mjs",
  "docs/demo/vendor",
  "cordis.patch.yml",
  "AGENTS.md",
  "package.json",
  "parts-manifest.json",
  "LICENSE",
];

export const REQUIRED_STAGED_CORE_FILES = Object.freeze([
  "cordis.patch.yml",
  "AGENTS.md",
  "loader/index.js",
  "dist/kernel.mjs",
  "daemon/server.mjs",
  "daemon/mcp-write-idempotency.mjs",
  "daemon/single-instance-gate.mjs",
  "daemon/ai-discovery-routes.mjs",
  "daemon/dsh-installer.mjs",
  "daemon/builtin-kits-routes.mjs",
  "daemon/peek-ui.mjs",
  "daemon/team-page.mjs",
  "daemon/team-page-client.mjs",
  "daemon/team-swarm.mjs",
  "daemon/team-swarm-routes.mjs",
  "daemon/team-swarm-page.mjs",
  "daemon/unified-room-projection.mjs",
  "daemon/unified-relay-client.mjs",
  "daemon/relay-transport-adapter.mjs",
  "daemon/im-bridge-adapter.mjs",
  "daemon/swarm-channel-adapter.mjs",
  "daemon/swarm-deploy.mjs",
  "scripts/exo-team.mjs",
  "scripts/exo-room.mjs",
  "scripts/exo-thought.mjs",
  "scripts/exo-api-observer.mjs",
  "scripts/exo-delivery-qa.mjs",
  "organs/workflow-branch.mjs",
  "organs/team/read-basis.mjs",
  "cortex/sources.mjs",
  "cortex/playbooks.mjs",
  "daemon/decision-live-state.mjs",
  "daemon/memory-sources-bridge.mjs",
  "daemon/ticket-detail.mjs",
  "bin/memory.mjs",
  "bin/ticket.mjs",
  "daemon/api-observer.mjs",
  "daemon/ui-error-humanizer.mjs",
  "daemon/thought-routes.mjs",
  "daemon/thought-service.mjs",
  "shells/codex/assist-local.mjs",
  "shells/codex/assist-protocol.mjs",
  "scripts/exo-swarm.mjs",
  "scripts/deploy-swarm-relay.mjs",
  "scripts/swarm-relay-server.mjs",
  "scripts/unified-relay-server.mjs",
  "scripts/project-attachment.mjs",
  "shells/codex/client.mjs",
  "shells/codex/index.mjs",
  "shells/codex/adapter.mjs",
  "shells/codex/runtime.mjs",
  "shells/codex/daily.mjs",
  "shells/codex/room-actions.mjs",
  "shells/codex/codex-mux-bridge.mjs",
  "shells/codex/codex-mux-setup.mjs",
  "shells/codex/hooks/hooks.json",
  "shells/codex/hooks/live-steer.mjs",
  "shells/examples/im-bridges/onebot-qq.mjs",
  "shells/examples/im-bridges/webhook-generic.mjs",
  "shells/ADAPTER_KIT.md",
  "shells/ECOSYSTEM_REUSE_KIT.md",
  "shells/dsh/index.mjs",
  "shells/ACADEMIC_WRITING_KIT.md",
  "shells/WORKFLOW_KIT.md",
  "shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs",
  "shells/examples/academic-writing-kit/guides/01_academic-prose-de-ai.md",
  "shells/examples/academic-writing-kit/guides/02_defense-ppt-and-script-de-ai.md",
  "shells/examples/academic-writing-kit/guides/03_build-your-own-style-baseline.md",
  "shells/examples/academic-writing-kit/guides/04_before-and-after-case-study.md",
  "shells/examples/workflows/academic-polishing-loop.json",
  "shells/examples/workflows/acoustic-tuning-loop.json",
  "shells/antigravity/ui/bridge.bundle.js",
  "examples/parts/mobile-companion.mjs",
]);

const EXCLUDED_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  ".shots",
  ".workbench",
  ".worktrees",
  "apps",
  "qa-artifacts",
  "sandbox",
  "__tests__",
  "test",
  "tests",
]);

function shouldSkipPath(relPosix, isDir) {
  const parts = relPosix.split("/").filter(Boolean);
  for (const part of parts) {
    if (EXCLUDED_DIR_NAMES.has(part)) return true;
  }
  if (isDir) return false;
  const name = basename(relPosix);
  if (/\.test\.[^/]+$/i.test(name) || /\.spec\.[^/]+$/i.test(name)) return true;
  if (name === ".DS_Store" || name === "Thumbs.db") return true;
  return false;
}

function copyFilteredRecursive(srcPath, destPath, repoRoot, stats) {
  const relPosix = relative(repoRoot, srcPath).replace(/\\/g, "/");
  const st = statSync(srcPath);
  if (st.isDirectory()) {
    if (shouldSkipPath(relPosix, true)) return;
    mkdirSync(destPath, { recursive: true });
    for (const entry of readdirSync(srcPath, { withFileTypes: true })) {
      copyFilteredRecursive(join(srcPath, entry.name), join(destPath, entry.name), repoRoot, stats);
    }
    return;
  }
  if (shouldSkipPath(relPosix, false)) return;
  mkdirSync(dirname(destPath), { recursive: true });
  copyFileSync(srcPath, destPath);
  stats.files += 1;
  stats.bytes += st.size;
}

export function ensureDesktopGitignore(desktopRoot = DESKTOP_ROOT) {
  const target = join(desktopRoot, ".gitignore");
  const required = ["node_modules/", ".staged/", "dist/", "*.exe", "*.zip", "*.log"];
  let existing = "";
  if (existsSync(target)) {
    existing = readFileSync(target, "utf8");
  }
  const lines = existing
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lineSet = new Set(lines);
  let changed = false;
  for (const item of required) {
    if (!lineSet.has(item)) {
      lines.push(item);
      lineSet.add(item);
      changed = true;
    }
  }
  if (!existsSync(target) || changed) {
    writeFileSync(target, `${lines.join("\n")}\n`, "utf8");
  }
  return target;
}

export function generateDesktopIcons(desktopRoot = DESKTOP_ROOT) {
  const buildDir = join(desktopRoot, "build");
  const iconsDir = join(buildDir, "icons");
  mkdirSync(iconsDir, { recursive: true });

  const sizes = [256, 64, 32, 16];
  const entries = [];
  const written = [];

  for (const size of sizes) {
    const png = renderAppIconPng(size, { status: "idle" });
    entries.push({ size, png });
    const iconFile = join(iconsDir, `icon-${size}.png`);
    writeFileSync(iconFile, png);
    written.push(iconFile);
    if (size === 256) {
      const mainPng = join(buildDir, "icon.png");
      writeFileSync(mainPng, png);
      written.push(mainPng);
    }
  }

  const icoBuf = buildMultiSizeIco(entries);
  const icoPath = join(buildDir, "icon.ico");
  writeFileSync(icoPath, icoBuf);
  written.push(icoPath);

  return {
    buildDir,
    iconsDir,
    iconPng: join(buildDir, "icon.png"),
    iconIco: icoPath,
    sizes,
    written,
  };
}

export function stageCoreAndRuntime(opts = {}) {
  const desktopRoot = resolve(opts.desktopRoot || DESKTOP_ROOT);
  const repoRoot = resolve(opts.repoRoot || REPO_ROOT);
  const nodeExecPath = resolve(opts.nodeExecPath || process.execPath);

  const majorNode = Number(String(process.versions.node || "0").split(".")[0]);
  if (!Number.isFinite(majorNode) || majorNode < 24) {
    throw new Error(`打包内置运行环境需要 Node 24 及以上版本，当前为 v${process.versions.node}`);
  }
  if (!existsSync(nodeExecPath)) {
    throw new Error(`未找到可复制的 Node 二进制文件：${nodeExecPath}`);
  }

  const stagedDir = join(desktopRoot, ".staged");
  const stagedCoreDir = join(stagedDir, "core");
  const stagedRuntimeDir = join(stagedDir, "runtime");

  rmSync(stagedDir, { recursive: true, force: true });
  mkdirSync(stagedCoreDir, { recursive: true });
  mkdirSync(stagedRuntimeDir, { recursive: true });

  const copyStats = { files: 0, bytes: 0 };
  const includedEntries = [];
  const missingEntries = [];

  for (const relEntry of CORE_STAGE_ENTRIES) {
    const src = join(repoRoot, relEntry);
    if (!existsSync(src)) {
      missingEntries.push(relEntry);
      continue;
    }
    const dest = join(stagedCoreDir, relEntry);
    copyFilteredRecursive(src, dest, repoRoot, copyStats);
    includedEntries.push(relEntry);
  }

  const bundledNodeName = process.platform === "win32" ? "node.exe" : "node";
  const stagedNodePath = join(stagedRuntimeDir, bundledNodeName);
  copyFileSync(nodeExecPath, stagedNodePath);
  const nodeBytes = statSync(stagedNodePath).size;

  const missingRequired = [];
  for (const relPath of REQUIRED_STAGED_CORE_FILES) {
    const absPath = join(stagedCoreDir, relPath);
    if (!existsSync(absPath) || statSync(absPath).size === 0) {
      missingRequired.push(relPath);
    }
  }
  if (missingRequired.length > 0) {
    throw new Error(
      `[stage-core] 缺少关键核心或随包离线教具文件（${missingRequired.length} 项）：\n  - ${missingRequired.join("\n  - ")}`,
    );
  }

  const icons = generateDesktopIcons(desktopRoot);
  const gitignorePath = ensureDesktopGitignore(desktopRoot);

  return {
    stagedDir,
    stagedCoreDir,
    stagedRuntimeDir,
    stagedNodePath,
    nodeVersion: process.versions.node,
    nodeBytes,
    coreFiles: copyStats.files,
    coreBytes: copyStats.bytes,
    includedEntries,
    missingEntries,
    verifiedCoreFiles: [...REQUIRED_STAGED_CORE_FILES],
    icons,
    gitignorePath,
  };
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  const result = stageCoreAndRuntime();
  const coreMb = (result.coreBytes / (1024 * 1024)).toFixed(2);
  const nodeMb = (result.nodeBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `[stage-core] 完成：核心 ${result.coreFiles} 个文件 (${coreMb} MB)，关键核心与离线教具硬校验 ${result.verifiedCoreFiles.length} 项全通，内置 Node v${result.nodeVersion} (${nodeMb} MB)，图标 ${result.icons.sizes.join("/")}px + icon.ico`,
  );
  if (result.missingEntries.length > 0) {
    console.log(`[stage-core] 跳过的可选路径：${result.missingEntries.join(", ")}`);
  }
}
