#!/usr/bin/env node
/**
 * One-command source-clone bootstrap & local AI plugin self-heal (`scripts/bootstrap.mjs`).
 *
 * Pure Node ESM, zero external dependencies. Solves the real-world source-clone trap where a
 * human or external AI runs `git clone ... && node daemon/server.mjs` without installing the
 * Antigravity / Codex / DSH / Cursor / Claude plugins or recording `<exoHome>/repo-root.txt`.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDesktopAiManager } from "../daemon/ai-discovery-routes.mjs";
import {
  ensureExoskeletonDaemon,
  probeDaemonHealth,
  readRuntimeInfo,
  resolveExoskeletonHome,
  resolveRuntimeFilePath,
} from "../daemon/ensure-daemon.mjs";

const DEFAULT_PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIN_NODE_MAJOR = 24;

export function parseBootstrapArgs(argv = []) {
  const flags = {
    checkOnly: false,
    sync: false,
    skipConnect: false,
    noStart: false,
    json: false,
    help: false,
    only: [],
    exoHome: "",
    homeDir: "",
    appDataDir: "",
    localAppDataDir: "",
    runtimeFilePath: "",
    workspaceDir: "",
    pkgRoot: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!tok) continue;
    if (tok === "-h" || tok === "--help") { flags.help = true; continue; }
    if (tok === "--check" || tok === "--check-only") { flags.checkOnly = true; continue; }
    if (tok === "--sync" || tok === "--reinstall") { flags.sync = true; continue; }
    if (tok === "--skip-connect") { flags.skipConnect = true; continue; }
    if (tok === "--no-start") { flags.noStart = true; continue; }
    if (tok === "--json") { flags.json = true; continue; }
    const eq = tok.indexOf("=");
    const key = eq >= 0 ? tok.slice(0, eq) : tok;
    const val = eq >= 0 ? tok.slice(eq + 1) : (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "");
    if (key === "--only" && val) {
      flags.only.push(...val.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    } else if (key === "--exo-home" && val) flags.exoHome = val;
    else if (key === "--home-dir" && val) flags.homeDir = val;
    else if (key === "--app-data-dir" && val) flags.appDataDir = val;
    else if (key === "--local-app-data-dir" && val) flags.localAppDataDir = val;
    else if (key === "--runtime-file" && val) flags.runtimeFilePath = val;
    else if (key === "--workspace-dir" && val) flags.workspaceDir = val;
    else if (key === "--pkg-root" && val) flags.pkgRoot = val;
  }
  return flags;
}

export async function runBootstrap(options = {}) {
  const pkgRoot = resolve(String(options.pkgRoot || DEFAULT_PKG_ROOT));
  const checkOnly = Boolean(options.checkOnly);
  const sync = Boolean(options.sync);
  const skipConnect = Boolean(options.skipConnect);
  const noStart = Boolean(options.noStart);
  const onlySet = Array.isArray(options.only) && options.only.length > 0
    ? new Set(options.only.map((x) => String(x).trim().toLowerCase()).filter(Boolean))
    : null;

  const nodeVersion = String(options.nodeVersion || process.versions.node || "0.0.0");
  const nodeMajor = Number(nodeVersion.split(".")[0]);
  const nodeOk = Number.isFinite(nodeMajor) && nodeMajor >= MIN_NODE_MAJOR;

  const kernelPath = join(pkgRoot, "dist", "kernel.mjs");
  const activePath = join(pkgRoot, "dist", "active.json");
  const kernelReady = existsSync(kernelPath) || existsSync(activePath);

  const env = options.env && typeof options.env === "object" ? options.env : process.env;
  const exoHome = options.exoHome
    ? resolve(String(options.exoHome))
    : resolveExoskeletonHome(undefined, env);
  const runtimeFilePath = options.runtimeFilePath
    ? resolve(String(options.runtimeFilePath))
    : resolveRuntimeFilePath({ homeDir: exoHome });

  let daemonInfo = null;
  let daemonOrigin = "";
  const probeFn = typeof options.probeDaemonHealthFn === "function" ? options.probeDaemonHealthFn : probeDaemonHealth;
  const ensureFn = typeof options.ensureDaemonFn === "function" ? options.ensureDaemonFn : ensureExoskeletonDaemon;

  const existingRt = readRuntimeInfo({ runtimeFilePath });
  if (existingRt?.origin) {
    const liveHealth = await probeFn(existingRt.origin, 1500);
    if (liveHealth?.ok === true) {
      daemonInfo = { ...existingRt, ...liveHealth, reused: true, online: true };
      daemonOrigin = daemonInfo.origin;
    }
  }

  const manager = createDesktopAiManager({
    exoHome,
    pkgRoot,
    runtimeFilePath,
    ...(options.homeDir ? { homeDir: resolve(String(options.homeDir)) } : {}),
    ...(options.appDataDir ? { appDataDir: resolve(String(options.appDataDir)) } : {}),
    ...(options.localAppDataDir ? { localAppDataDir: resolve(String(options.localAppDataDir)) } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.execPath ? { execPath: options.execPath } : {}),
    getOrigin: () => daemonOrigin,
  });

  let repoRootPointerPath = "";
  if (!checkOnly) {
    repoRootPointerPath = manager.recordRepoRoot();
  }

  const beforeScan = manager.discoverAis();
  const actions = [];

  for (const item of beforeScan.detected) {
    if (onlySet && !onlySet.has(item.id)) {
      actions.push({ id: item.id, name: item.name, status: "filtered_out", configPath: item.configPath });
      continue;
    }
    const needsRepair = item.installed && item.incomplete === true;
    const needsInstall = !item.installed;
    const shouldWrite = !checkOnly && !skipConnect && item.canAutoConnect && (needsInstall || needsRepair || sync);

    if (shouldWrite) {
      try {
        const res = manager.connectAi(item.id);
        actions.push({
          id: item.id,
          name: item.name,
          status: needsRepair ? "repaired" : (needsInstall ? "installed" : "synced"),
          configPath: res.configPath,
          backupPath: res.backupPath,
          needsRestart: Boolean(res.needsRestart),
          message: res.message,
        });
      } catch (err) {
        actions.push({
          id: item.id,
          name: item.name,
          status: "failed",
          configPath: item.configPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      continue;
    }

    if (item.installed && !needsRepair) {
      actions.push({ id: item.id, name: item.name, status: "already_installed", configPath: item.configPath });
    } else if (!item.canAutoConnect) {
      actions.push({
        id: item.id,
        name: item.name,
        status: "skipped_not_ready",
        configPath: item.configPath,
        message: `${item.name} 尚未生成默认配置目录，请先打开一次该软件后再运行本命令，或到工作台「本机软件」手动指定目录。`,
      });
    } else {
      actions.push({
        id: item.id,
        name: item.name,
        status: needsRepair ? "needs_repair" : "needs_install",
        configPath: item.configPath,
        ...(Array.isArray(item.missingFiles) ? { missingFiles: item.missingFiles } : {}),
      });
    }
  }

  let daemonError = "";
  if (!checkOnly && !noStart && !daemonInfo) {
    if (!nodeOk) {
      daemonError = `当前 Node.js 版本为 v${nodeVersion}，需要 Node.js >= ${MIN_NODE_MAJOR}。`;
    } else if (!kernelReady) {
      daemonError = "缺少预置内核 dist/kernel.mjs，请先执行 npm install && npm run build。";
    } else {
      try {
        const ensureOpts = {
          homeDir: exoHome,
          runtimeFilePath,
          serverScript: join(pkgRoot, "daemon", "server.mjs"),
          ...(options.workspaceDir ? { workspaceDir: resolve(String(options.workspaceDir)) } : {}),
          ...(options.isolated === true ? { isolated: true, legacyEndpointPath: null, port: 0 } : {}),
        };
        const started = await ensureFn(ensureOpts);
        const verified = started?.origin ? await probeFn(started.origin, 2000) : null;
        if (verified?.ok === true) {
          daemonInfo = { ...started, ...verified, online: true };
          daemonOrigin = daemonInfo.origin;
        } else {
          daemonError = "已尝试启动中枢，但 /health 探活未通过。";
        }
      } catch (err) {
        daemonError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const afterScan = manager.discoverAis();
  const hasFailedAction = actions.some((a) => a.status === "failed");
  const ok = Boolean(nodeOk && kernelReady && !hasFailedAction && !daemonError && (checkOnly || noStart || daemonInfo?.online === true));

  return {
    ok,
    checkOnly,
    nodeVersion,
    nodeOk,
    kernelReady,
    pkgRoot,
    exoHome,
    runtimeFilePath,
    repoRootPointerPath,
    daemon: daemonInfo
      ? {
          online: true,
          reused: Boolean(daemonInfo.reused),
          pid: daemonInfo.pid,
          port: daemonInfo.port,
          origin: daemonInfo.origin,
          uiUrl: daemonInfo.uiUrl || `${daemonInfo.origin}/`,
        }
      : {
          online: false,
          skipped: Boolean(checkOnly || noStart),
          ...(daemonError ? { error: daemonError } : {}),
        },
    detected: afterScan.detected,
    actions,
  };
}

export function formatBootstrapReport(res) {
  const lines = [];
  lines.push(res.checkOnly ? "外骨骼本机环境体检（只读）" : "外骨骼源码一键引导与插件自愈完成");
  lines.push(`- 运行环境：Node v${res.nodeVersion}（${res.nodeOk ? "满足 >=24" : "版本过低，请升级至 Node 24+"}）· 预置内核：${res.kernelReady ? "就绪" : "缺失，请先运行 npm install && npm run build"}`);
  if (res.repoRootPointerPath) {
    lines.push(`- 源码路径登记：已写入 ${res.repoRootPointerPath}（任意克隆目录均可冷启动中枢）`);
  }
  if (res.daemon?.online) {
    lines.push(`- 本地核心：在线（${res.daemon.reused ? "复用已有实例" : "已后台拉起"} · PID ${res.daemon.pid} · 控制台 ${res.daemon.uiUrl}）`);
  } else if (res.daemon?.skipped) {
    lines.push("- 本地核心：本次未启动（已按参数跳过）");
  } else {
    lines.push(`- 本地核心：未就绪（${res.daemon?.error || "未知原因"}）`);
  }

  if (res.actions.length === 0) {
    lines.push("- 本机 AI 插件：未在默认路径发现 Antigravity / Codex / DSH / Cursor / Claude，可直接打开网页控制台或按需手动指定目录。");
  } else {
    lines.push("- 本机 AI 插件状态：");
    const labels = {
      installed: "已自动装好（原有配置已备份），重启或刷新该软件即可生效",
      repaired: "检测到缺件并已自动补齐修复，重启或刷新该软件即可生效",
      synced: "已同步覆盖为当前源码版本（原配置已备份），重启或刷新生效",
      already_installed: "已安装且文件完整",
      needs_install: "未安装（去掉 --check 运行本命令即可一键装好）",
      needs_repair: "已装但缺少关键文件（去掉 --check 运行本命令即可自动修复）",
      skipped_not_ready: "检测到软件但暂未生成默认配置目录",
      filtered_out: "已按 --only 跳过",
      failed: "安装失败",
    };
    for (const a of res.actions) {
      const detail = a.error || a.message || labels[a.status] || a.status;
      lines.push(`  * ${a.name} (${a.id}): ${detail}${a.configPath ? ` [${a.configPath}]` : ""}`);
    }
  }
  return lines.join("\n");
}

function printHelp() {
  console.log([
    "用法：node scripts/bootstrap.mjs [选项]",
    "  默认行为：登记源码目录 -> 自动备份并装好本机已检测到的 Antigravity / Codex / DSH / Cursor / Claude 插件 -> 静默拉起单实例中枢并探活。",
    "  --check                 只读体检，不改动任何配置也不启动中枢",
    "  --sync / --reinstall    强制用当前源码同步更新已安装的插件",
    "  --only <id1,id2>        仅处理指定软件（如 --only antigravity,codex）",
    "  --skip-connect          跳过插件安装，仅登记源码目录并拉起中枢",
    "  --no-start              仅登记源码目录与装插件，不拉起后台中枢",
    "  --json                  输出结构化 JSON",
  ].join("\n"));
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  const flags = parseBootstrapArgs(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    process.exit(0);
  }
  runBootstrap(flags)
    .then((res) => {
      console.log(flags.json ? JSON.stringify(res, null, 2) : formatBootstrapReport(res));
      if (!res.ok) process.exitCode = 1;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(flags.json ? JSON.stringify({ ok: false, error: msg }) : `引导执行失败：${msg}`);
      process.exitCode = 1;
    });
}
