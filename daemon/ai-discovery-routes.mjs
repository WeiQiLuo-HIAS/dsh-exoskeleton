/**
 * Desktop AI auto-discovery, backup-first connect/disconnect, and optional
 * direct-brain configuration & chat (`daemon/ai-discovery-routes.mjs`).
 * Pure Node ESM, zero external dependencies, <= 340 LOC.
 */
import { callDirectModel, prepareDirectDraft, readDirectJsonBody } from "./direct-media.mjs";
import { readJsonBody as readJsonBodyShared, sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteText, buildLocalEndpointInfo, copyDirFiltered, detectAntigravityInstallation, detectDshInstallation, installDshPlugin, readJsonObjSafe, resolveAntigravityTargetDir, uninstallDshPlugin } from "./dsh-installer.mjs";

const DEFAULT_PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BODY_BYTES = 1024 * 1024;
const SKIP_COPY_DIRS = new Set(["ui-src", "node_modules", ".shots", "test", "tests", "__tests__"]);
export const ANTIGRAVITY_REQUIRED_FILES = Object.freeze([
  "plugin.json",
  "mcp_config.json",
  "hooks.json",
  join("hooks", "exo-hook.mjs"),
  join("server", "mcp-server.mjs"),
  join("sidecars", "project-inbox", "receiver.mjs"),
  join("sidecars", "project-inbox", "sidecar.json"),
  join("sidecars", "workbench-ui", "proxy.mjs"),
  join("sidecars", "workbench-ui", "sidecar.json"),
  join("skills", "exoskeleton", "SKILL.md"),
  join("ui", "bridge.bundle.js"),
]);
export const CODEX_PLUGIN_SYNC_FILES = Object.freeze([
  "index.mjs",
  "adapter.mjs",
  "client.mjs",
  "runtime.mjs",
  "daily.mjs",
  "room-actions.mjs",
  "delivery-claim.mjs",
  join("hooks", "live-steer.mjs"),
  join("hooks", "direction.mjs"),
]);

function sha256File(filePath) {
  try {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex");
  } catch {
    return "";
  }
}

function inspectPluginFilesIntegrity(targetDir, requiredFiles, sourceDir = "") {
  const missingFiles = [];
  const outdatedFiles = [];
  const hasSource = Boolean(sourceDir && existsSync(sourceDir));
  for (const rel of requiredFiles) {
    const dst = join(targetDir, rel);
    if (!existsSync(dst)) {
      missingFiles.push(rel);
      continue;
    }
    if (hasSource) {
      const src = join(sourceDir, rel);
      if (existsSync(src)) {
        const srcHash = sha256File(src);
        const dstHash = sha256File(dst);
        if (srcHash && dstHash && srcHash !== dstHash) {
          outdatedFiles.push(rel);
        }
      }
    }
  }
  return {
    ok: missingFiles.length === 0,
    missingFiles,
    outdatedFiles,
    upToDate: missingFiles.length === 0 && outdatedFiles.length === 0,
  };
}

export function inspectAntigravityPluginIntegrity(targetDir, sourceDir = "") {
  return inspectPluginFilesIntegrity(targetDir, ANTIGRAVITY_REQUIRED_FILES, sourceDir);
}

function findCodexPluginCacheDirs(codexHome) {
  const cacheRoot = join(codexHome, "plugins", "cache");
  if (!existsSync(cacheRoot)) return [];
  const hits = [];
  try {
    for (const market of readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!market?.isDirectory()) continue;
      const pluginBase = join(cacheRoot, market.name, "exoskeleton-codex");
      if (!existsSync(pluginBase)) continue;
      for (const ver of readdirSync(pluginBase, { withFileTypes: true })) {
        if (!ver?.isDirectory()) continue;
        hits.push(join(pluginBase, ver.name));
      }
    }
  } catch {}
  return hits;
}

function disableCodexPluginSections(rawText) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inExoPlugin = false;
  for (const line of lines) {
    const trimmed = line.replace(/#.*$/, "").trim();
    const secMatch = trimmed.match(/^\[(.+)\]$/);
    if (secMatch) {
      inExoPlugin = /^plugins\.(?:"exoskeleton-codex(?:@[^"]+)?"|'exoskeleton-codex(?:@[^']+)?'|exoskeleton-codex)$/i.test(secMatch[1].trim());
      out.push(line);
      continue;
    }
    if (inExoPlugin && /^enabled\s*=\s*true\s*$/i.test(trimmed)) {
      out.push(line.replace(/true/i, "false"));
      continue;
    }
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const ALLOWED_CONNECT_IDS = new Set(["antigravity", "dsh", "codex", "cursor", "claude-desktop", "claude-code", "gemini-cli"]);
const API_PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const LOOPBACK_CB_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;
const isShellDispatchable = (shell) => Boolean(shell && shell.connected !== false && (shell.callable === true || (typeof shell.callbackUrl === "string" && LOOPBACK_CB_RE.test(shell.callbackUrl.trim()))));
const PROVIDER_PRESETS = {
  anthropic: { name: "Claude (Anthropic)", baseUrl: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" },
  gemini: { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  moonshot: { name: "Moonshot (Kimi)", baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
  zhipu: { name: "智谱清言", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash" },
  qwen: { name: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  openai: { name: "OpenAI 兼容", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
};
const HABIT_TRIGGER_RE = /(?:记住我的|帮我记住|请记住|记住习惯|以后都|长期习惯|平时习惯|不要再问我)/;
const DIRECT_SYSTEM_PROMPT = "你是桌面外骨骼的贴身助手，用自然简洁的大白话交流，不要用技术黑话。首次交流先简短问候，帮用户立刻办成眼前小事。若用户明确交代了长期习惯、写作风格或做事偏好，请正常回复并在末尾附一行：<remember title=\"简短标题\">要记住的正面内容</remember>；其余时候不要输出该标签。";

const cleanStr = (v, max = 300) => cleanStrShared(v, max);
const makeTsTag = () => new Date().toISOString().replace(/[:.]/g, "-");
const readJsonDefault = (req) => readJsonBodyShared(req, MAX_BODY_BYTES);
function hasExoMcpEntry(filePath) {
  const servers = readJsonObjSafe(filePath)?.mcpServers;
  return Boolean(servers && typeof servers === "object" && !Array.isArray(servers) && Object.keys(servers).some((k) => k.toLowerCase().includes("exoskeleton")));
}
function findCmdInEnvPath(cmdName, envObj, platformName) {
  const rawPath = String(envObj?.PATH || envObj?.Path || "");
  if (!rawPath) return "";
  const isWin = platformName === "win32";
  const suffixes = isWin ? [".exe", ".cmd", ".ps1", ".bat", ""] : [""];
  for (const dir of rawPath.split(delimiter).map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean)) {
    for (const ext of suffixes) {
      const cand = join(dir, `${cmdName}${ext}`);
      try { if (existsSync(cand) && statSync(cand).isFile()) return cand; } catch {}
    }
  }
  return "";
}
function parseCodexExoState(filePath) {
  const state = { pluginEnabled: false, directMcpConfigured: false };
  if (!filePath || !existsSync(filePath)) return state;
  let text = "";
  try { text = readFileSync(filePath, "utf8"); } catch { return state; }
  let section = "";
  let inExoMcp = false;
  let exoMcpDisabled = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      if (inExoMcp && !exoMcpDisabled) state.directMcpConfigured = true;
      section = secMatch[1].trim();
      inExoMcp = /^mcp_servers\.(?:exo_codex|exoskeleton|"exo_codex"|"exoskeleton")$/i.test(section);
      exoMcpDisabled = false;
      continue;
    }
    if (inExoMcp && /^enabled\s*=\s*false\s*$/i.test(line)) {
      exoMcpDisabled = true;
    }
    if (/^plugins\.(?:"exoskeleton-codex(?:@[^"]+)?"|'exoskeleton-codex(?:@[^']+)?'|exoskeleton-codex)$/i.test(section) && /^enabled\s*=\s*true\s*$/i.test(line)) {
      state.pluginEnabled = true;
    }
  }
  if (inExoMcp && !exoMcpDisabled) state.directMcpConfigured = true;
  return state;
}
function removeTomlSections(rawText, sectionMatcher) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const trimmed = line.replace(/#.*$/, "").trim();
    const secMatch = trimmed.match(/^\[(.+)\]$/);
    if (secMatch) {
      skipping = sectionMatcher(secMatch[1].trim());
      if (skipping) continue;
    }
    if (!skipping) out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
export function maskApiKey(rawKey) {
  const k = typeof rawKey === "string" ? rawKey.trim() : "";
  return !k ? "" : (k.length <= 8 ? "****" : `${k.slice(0, 4)}****${k.slice(-4)}`);
}

export function detectDirectProvider({ apiKey = "", provider = "", baseUrl = "", model = "" } = {}) {
  const k = cleanStr(apiKey, 400), rawProv = cleanStr(provider, 40).toLowerCase();
  const rawBase = cleanStr(baseUrl, 400).replace(/\/+$/, ""), rawModel = cleanStr(model, 120);
  let id = PROVIDER_PRESETS[rawProv] ? rawProv : "";
  if (!id && rawBase) {
    const low = rawBase.toLowerCase();
    id = low.includes("anthropic") ? "anthropic" : low.includes("generativelanguage.googleapis") ? "gemini"
      : low.includes("deepseek") ? "deepseek" : low.includes("moonshot") ? "moonshot"
      : low.includes("bigmodel.cn") ? "zhipu" : (low.includes("dashscope") || low.includes("aliyuncs")) ? "qwen" : "openai";
  }
  if (!id) {
    id = k.startsWith("sk-ant-") ? "anthropic" : k.startsWith("AIza") ? "gemini"
      : /^[0-9a-f]{24,}\.[A-Za-z0-9_-]{8,}$/i.test(k) ? "zhipu" : /^sk-[0-9a-f]{32}$/.test(k) ? "deepseek" : "openai";
  }
  const preset = PROVIDER_PRESETS[id] || PROVIDER_PRESETS.openai;
  const resolvedBase = rawBase || preset.baseUrl;
  let parsedUrl;
  try { parsedUrl = new URL(resolvedBase); } catch { throw new Error("接口地址格式不对，请填写正确的 http 或 https 网址"); }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") throw new Error("接口地址只支持 http 或 https 协议");
  return { provider: id, providerName: preset.name, baseUrl: resolvedBase, model: rawModel || preset.model };
}

export function createDesktopAiManager(opts = {}) {
  const exoHome = resolve(String(opts.exoHome || join(homedir(), ".exoskeleton")));
  const pkgRoot = resolve(String(opts.pkgRoot || DEFAULT_PKG_ROOT));
  const runtimeFilePath = resolve(String(opts.runtimeFilePath || join(exoHome, "runtime.json")));
  const hasCustomHome = Boolean(opts.homeDir);
  const homeDir = resolve(String(opts.homeDir || homedir()));
  const env = opts.env && typeof opts.env === "object" ? opts.env : (hasCustomHome ? {} : process.env);
  const platform = String(opts.platform || process.platform);
  const appDataDir = opts.appDataDir
    ? resolve(String(opts.appDataDir))
    : (platform === "darwin" ? join(homeDir, "Library", "Application Support") : (platform === "win32" ? resolve((!hasCustomHome && env.APPDATA) || join(homeDir, "AppData", "Roaming")) : join(homeDir, ".config")));
  const localAppDataDir = opts.localAppDataDir
    ? resolve(String(opts.localAppDataDir))
    : (platform === "darwin" ? join(homeDir, "Library", "Application Support") : (platform === "win32" ? resolve((!hasCustomHome && env.LOCALAPPDATA) || join(homeDir, "AppData", "Local")) : join(homeDir, ".local", "share")));
  const execPath = String(opts.execPath || process.execPath);
  const getOrigin = typeof opts.getOrigin === "function" ? opts.getOrigin : () => "";
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const isHostDispatchable = typeof opts.isHostDispatchable === "function" ? opts.isHostDispatchable : () => false;

  const backupsIndexPath = join(exoHome, "desktop-ai-backups.json");
  const brainConfigPath = join(exoHome, "desktop-brain.json");
  const apiProfilesDir = join(exoHome, "api-profiles");
  const repoRootPointerPath = join(exoHome, "repo-root.txt");
  const bridgeScriptPath = join(pkgRoot, "scripts", "mcp-bridge.mjs");
  const codexSourceDir = join(pkgRoot, "shells", "codex");
  const codexEntryScriptPath = join(codexSourceDir, "index.mjs");
  const agySourceDir = join(pkgRoot, "shells", "antigravity");

  const readBackupsIndex = () => readJsonObjSafe(backupsIndexPath) || {};
  const saveBackupRecord = (id, rec) => {
    const all = readBackupsIndex();
    all[id] = { ...rec, updatedAt: new Date().toISOString() };
    atomicWriteText(backupsIndexPath, `${JSON.stringify(all, null, 2)}\n`);
  };
  const recordRepoRoot = () => {
    if (!existsSync(join(pkgRoot, "daemon", "server.mjs"))) return "";
    atomicWriteText(repoRootPointerPath, `${pkgRoot}\n`);
    return repoRootPointerPath;
  };

  function getLiveShellMap() {
    const map = new Map();
    for (const s of getConnectedShells() || []) {
      if (s && s.connected !== false && typeof s.hostId === "string" && s.hostId.trim()) map.set(s.hostId.trim().toLowerCase(), s);
    }
    return map;
  }

  function getTargets() {
    const backups = readBackupsIndex();
    const agyInfo = detectAntigravityInstallation({ homeDir, appDataDir, localAppDataDir, savedTargetDir: backups.antigravity?.configPath || "" });
    const dshInfo = detectDshInstallation({ homeDir, appDataDir, localAppDataDir, env, savedProfileDir: backups.dsh?.profileDir || "" });
    const cursorDir = join(homeDir, ".cursor"), claudeDir = join(appDataDir, "Claude");
    const claudeCodeJson = join(homeDir, ".claude.json"), claudeCodeDir = join(homeDir, ".claude");
    const geminiSettings = join(homeDir, ".gemini", "settings.json");
    const codexHome = typeof env?.CODEX_HOME === "string" && env.CODEX_HOME.trim() ? resolve(env.CODEX_HOME.trim()) : join(homeDir, ".codex");
    const codexConfigToml = join(codexHome, "config.toml");
    const codexLocalAppDir = join(localAppDataDir, "OpenAI", "Codex");
    const codexCliPath = findCmdInEnvPath("codex", env, platform);
    return [
      { id: "antigravity", name: "Antigravity", tier: "primary", mode: "plugin", configPath: agyInfo.targetDir, canAutoConnect: agyInfo.canAutoConnect, exists: () => agyInfo.detected, installed: () => agyInfo.installed },
      { id: "dsh", name: "DeepSeek Harness (DSH)", tier: "primary", mode: "plugin", dshDir: dshInfo.dshDir, configPath: dshInfo.configPath, canAutoConnect: dshInfo.canAutoConnect, exists: () => dshInfo.detected, installed: () => dshInfo.installed },
      {
        id: "codex", name: "Codex", tier: "primary", mode: "mcp", codexHome, configPath: codexConfigToml, canAutoConnect: true,
        exists: () => existsSync(codexLocalAppDir) || existsSync(codexHome) || Boolean(codexCliPath),
        installed: () => { const st = parseCodexExoState(codexConfigToml); return st.pluginEnabled || st.directMcpConfigured; },
      },
      { id: "cursor", name: "Cursor", tier: "community", mode: "mcp", configPath: join(cursorDir, "mcp.json"), canAutoConnect: true, exists: () => existsSync(cursorDir), installed: () => hasExoMcpEntry(join(cursorDir, "mcp.json")) },
      { id: "claude-desktop", name: "Claude Desktop", tier: "community", mode: "mcp", configPath: join(claudeDir, "claude_desktop_config.json"), canAutoConnect: true, exists: () => existsSync(claudeDir), installed: () => hasExoMcpEntry(join(claudeDir, "claude_desktop_config.json")) },
      { id: "claude-code", name: "Claude Code", tier: "community", mode: "mcp", configPath: claudeCodeJson, canAutoConnect: true, exists: () => existsSync(claudeCodeJson) || existsSync(claudeCodeDir), installed: () => hasExoMcpEntry(claudeCodeJson) || hasExoMcpEntry(join(claudeCodeDir, "settings.json")) },
      { id: "gemini-cli", name: "Gemini CLI", tier: "community", mode: "mcp", configPath: geminiSettings, canAutoConnect: true, exists: () => existsSync(geminiSettings), installed: () => hasExoMcpEntry(geminiSettings) },
    ];
  }

  function discoverAis() {
    const liveMap = getLiveShellMap();
    const detected = getTargets().filter((t) => t.exists()).map((t) => {
      const installed = Boolean(t.installed()), liveShell = liveMap.get(t.id) || null, live = Boolean(liveShell);
      const agyIntegrity = t.id === "antigravity" && installed ? inspectAntigravityPluginIntegrity(t.configPath, agySourceDir) : null;
      let codexPluginMeta = null;
      if (t.id === "codex" && installed) {
        const st = parseCodexExoState(t.configPath);
        if (st.pluginEnabled && t.codexHome) {
          const cacheDirs = findCodexPluginCacheDirs(t.codexHome);
          const outdatedFiles = new Set();
          for (const dir of cacheDirs) {
            const check = inspectPluginFilesIntegrity(dir, CODEX_PLUGIN_SYNC_FILES, codexSourceDir);
            for (const f of [...check.missingFiles, ...check.outdatedFiles]) outdatedFiles.add(f);
          }
          codexPluginMeta = {
            pluginMode: true,
            pluginCacheDirs: cacheDirs,
            outdated: outdatedFiles.size > 0,
            outdatedFiles: [...outdatedFiles],
          };
        }
      }
      return {
        id: t.id, name: t.name, tier: t.tier, mode: t.mode, configPath: t.configPath,
        canAutoConnect: Boolean(t.canAutoConnect), installReady: Boolean(t.canAutoConnect),
        installed, configured: installed,
        ...(agyIntegrity ? {
          incomplete: !agyIntegrity.ok,
          missingFiles: agyIntegrity.missingFiles,
          outdated: !agyIntegrity.upToDate,
          outdatedFiles: agyIntegrity.outdatedFiles,
        } : {}),
        ...(codexPluginMeta || {}),
        live, dispatchable: isShellDispatchable(liveShell) || Boolean(isHostDispatchable(t.id, liveShell)),
        connected: live,
        needsRestart: installed && !live,
      };
    });
    const localEndpoint = buildLocalEndpointInfo({ origin: getOrigin(), runtimeFilePath, pkgRoot });
    return {
      ok: true, detected, localEndpoint,
      detectedCount: detected.length,
      installedCount: detected.filter((x) => x.installed).length,
      configuredCount: detected.filter((x) => x.configured).length,
      liveCount: detected.filter((x) => x.live).length,
      dispatchableCount: detected.filter((x) => x.dispatchable).length,
      connectedCount: detected.filter((x) => x.connected).length,
    };
  }

  function connectAi(id, extra = {}) {
    if (!ALLOWED_CONNECT_IDS.has(id)) throw new Error(`暂不支持自动连接：${id || "(空)"}`);
    const target = getTargets().find((t) => t.id === id);
    if (!target) throw new Error(`未找到目标软件：${id}`);
    const customDir = cleanStr(extra?.customDir, 600);
    const ts = makeTsTag(), live = getLiveShellMap().has(id);
    if (id === "dsh") {
      const res = installDshPlugin({ dshDir: target.dshDir || join(homeDir, ".dsh"), customDir, pkgRoot, platform, tsTag: ts, saveBackupRecord, atomicWriteText });
      recordRepoRoot();
      return { ok: true, id: "dsh", name: "DeepSeek Harness (DSH)", installed: true, configured: true, live, connected: live, needsRestart: !live, configPath: res.configPath, backupPath: res.backupPath, message: "外骨骼插件已经帮你装进 DSH 了（原有配置已自动备份）。现在重启一次 DSH 就能自动连上。" };
    }
    if (id === "antigravity") {
      if (!existsSync(agySourceDir) || !statSync(agySourceDir).isDirectory()) throw new Error("未找到随包附带的 Antigravity 插件目录");
      const targetDir = resolveAntigravityTargetDir(customDir, target.configPath);
      const existedBefore = existsSync(join(targetDir, "plugin.json"));
      const backupPath = join(dirname(targetDir), `exoskeleton-shell.exo-backup-${ts}.json`);
      atomicWriteText(backupPath, existedBefore ? readFileSync(join(targetDir, "plugin.json"), "utf8") : `${JSON.stringify({ existedBefore: false }, null, 2)}\n`);
      saveBackupRecord(id, { id, configPath: targetDir, backupPath, existedBefore });
      copyDirFiltered(agySourceDir, targetDir, SKIP_COPY_DIRS);
      const integrity = inspectAntigravityPluginIntegrity(targetDir, agySourceDir);
      if (!integrity.ok) throw new Error(`装入 ${target.name} 插件后缺少关键文件（${integrity.missingFiles.join("、")}），请检查源码目录完整性`);
      const repoPointer = recordRepoRoot();
      return { ok: true, id, name: target.name, installed: true, configured: true, incomplete: false, outdated: !integrity.upToDate, outdatedFiles: integrity.outdatedFiles, live, connected: live, needsRestart: !live, configPath: targetDir, backupPath, ...(repoPointer ? { repoRootPointerPath: repoPointer } : {}), message: `已将外骨骼插件装入 ${target.name}（原有配置已自动留存备份），重启或刷新插件后即可连上。` };
    }
    if (id === "codex") {
      const cfgPath = target.configPath;
      const existedBefore = existsSync(cfgPath);
      const rawOrig = existedBefore ? readFileSync(cfgPath, "utf8") : "";
      const codexState = parseCodexExoState(cfgPath);
      const backupPath = join(dirname(cfgPath), `${basename(cfgPath)}.exo-backup-${ts}.toml`);
      atomicWriteText(backupPath, rawOrig);
      saveBackupRecord(id, { id, configPath: cfgPath, backupPath, existedBefore, pluginMode: codexState.pluginEnabled });
      const syncedPluginCacheDirs = [];
      if (codexState.pluginEnabled) {
        if (target.codexHome && existsSync(codexSourceDir)) {
          for (const cacheDir of findCodexPluginCacheDirs(target.codexHome)) {
            copyDirFiltered(codexSourceDir, cacheDir, SKIP_COPY_DIRS);
            syncedPluginCacheDirs.push(cacheDir);
          }
        }
      } else {
        const entryScript = existsSync(codexEntryScriptPath) ? codexEntryScriptPath : bridgeScriptPath;
        const cleaned = removeTomlSections(rawOrig, (sec) => /^mcp_servers\.(?:exo_codex|exoskeleton|"exo_codex"|"exoskeleton")$/i.test(sec));
        const block = `[mcp_servers.exo_codex]\ncommand = ${JSON.stringify(execPath)}\nargs = [${JSON.stringify(entryScript)}]\n`;
        const nextText = cleaned ? `${cleaned}\n\n${block}` : block;
        atomicWriteText(cfgPath, nextText);
      }
      recordRepoRoot();
      return {
        ok: true, id: "codex", name: target.name, installed: true, configured: true, live, connected: live, needsRestart: !live, configPath: cfgPath, backupPath,
        ...(codexState.pluginEnabled ? { pluginMode: true, syncedPluginCacheDirs } : {}),
        message: codexState.pluginEnabled
          ? (syncedPluginCacheDirs.length > 0
            ? `已同步 ${target.name} 外骨骼插件缓存（${syncedPluginCacheDirs.length} 处）并留存配置备份，重启或新开会话后生效。`
            : `检测到 ${target.name} 已启用外骨骼本地插件（原有配置已备份）。`)
          : (live ? `已连上 ${target.name}，原有配置已自动留存备份。` : `已写入 ${target.name} 配置并保留备份，重启或新开会话后即可生效。`),
      };
    }
    const cfgPath = target.configPath, existedBefore = existsSync(cfgPath);
    let existingObj = {}, rawOrig = "{}\n";
    if (existedBefore) {
      rawOrig = readFileSync(cfgPath, "utf8");
      try {
        const parsed = rawOrig.trim() ? JSON.parse(rawOrig) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("配置不是对象");
        existingObj = parsed;
      } catch { throw new Error(`${target.name} 原有配置文件格式异常，为避免损坏未作改动`); }
    }
    const backupPath = join(dirname(cfgPath), `${basename(cfgPath)}.exo-backup-${ts}.json`);
    atomicWriteText(backupPath, rawOrig);
    saveBackupRecord(id, { id, configPath: cfgPath, backupPath, existedBefore, hadMcpServers: Object.prototype.hasOwnProperty.call(existingObj, "mcpServers") });
    const prevServers = existingObj.mcpServers && typeof existingObj.mcpServers === "object" && !Array.isArray(existingObj.mcpServers) ? { ...existingObj.mcpServers } : {};
    prevServers.exoskeleton = { command: execPath, args: [bridgeScriptPath] };
    atomicWriteText(cfgPath, `${JSON.stringify({ ...existingObj, mcpServers: prevServers }, null, 2)}\n`);
    recordRepoRoot();
    return { ok: true, id, name: target.name, installed: true, configured: true, live, connected: live, needsRestart: !live, configPath: cfgPath, backupPath, message: live ? `已连上 ${target.name}，原有配置已自动留存备份。` : `已写入 ${target.name} 配置并保留备份，尚未确认在线。` };
  }

  function disconnectAi(id) {
    if (!ALLOWED_CONNECT_IDS.has(id)) throw new Error(`不支持断开该项：${id || "(空)"}`);
    const target = getTargets().find((t) => t.id === id), rec = readBackupsIndex()[id] || null, live = getLiveShellMap().has(id);
    if (id === "dsh") {
      const res = uninstallDshPlugin({ dshDir: target.dshDir || join(homeDir, ".dsh"), rec, atomicWriteText });
      return { ok: true, id: "dsh", name: "DeepSeek Harness (DSH)", installed: false, live, connected: live, needsRestart: false, restoredFromBackup: res.restoredFromBackup, message: "已安全卸载 DSH 中的外骨骼插件，原有依赖与配置未受影响。" };
    }
    if (id === "antigravity") {
      const rmTarget = rec?.configPath && existsSync(rec.configPath) ? rec.configPath : target.configPath;
      if (existsSync(rmTarget)) rmSync(rmTarget, { recursive: true, force: true });
      return { ok: true, id, name: target.name, installed: false, live, connected: live, needsRestart: false, restoredFromBackup: Boolean(rec), message: `已安全断开 ${target.name}，未影响其他插件。` };
    }
    if (id === "codex") {
      const cfgPath = target.configPath;
      if (!existsSync(cfgPath)) return { ok: true, id: "codex", name: target.name, installed: false, live, connected: live, needsRestart: false, restoredFromBackup: false, message: `已安全断开 ${target.name}。` };
      const curRaw = readFileSync(cfgPath, "utf8");
      const withoutMcp = removeTomlSections(curRaw, (sec) => /^mcp_servers\.(?:exo_codex|exoskeleton|"exo_codex"|"exoskeleton")$/i.test(sec));
      const cleaned = disableCodexPluginSections(withoutMcp);
      let restoredFromBackup = false;
      if (rec?.existedBefore === false && !cleaned) {
        rmSync(cfgPath, { force: true });
        restoredFromBackup = true;
      } else if (rec?.backupPath && existsSync(rec.backupPath)) {
        const origRaw = readFileSync(rec.backupPath, "utf8");
        if (cleaned === origRaw.replace(/\r\n/g, "\n").trim()) {
          atomicWriteText(cfgPath, origRaw);
          restoredFromBackup = true;
        } else {
          atomicWriteText(cfgPath, cleaned ? `${cleaned}\n` : "");
        }
      } else {
        atomicWriteText(cfgPath, cleaned ? `${cleaned}\n` : "");
      }
      return { ok: true, id: "codex", name: target.name, installed: false, live, connected: live, needsRestart: false, restoredFromBackup, message: `已安全断开 ${target.name}，原有配置已恢复。` };
    }
    const cfgPath = target.configPath;
    if (!existsSync(cfgPath)) return { ok: true, id, name: target.name, installed: false, live, connected: false, needsRestart: false, restoredFromBackup: false, message: `已安全断开 ${target.name}。` };
    const curObj = readJsonObjSafe(cfgPath);
    if (!curObj) throw new Error(`${target.name} 配置文件格式异常，未自动改动`);
    const nextObj = { ...curObj };
    if (nextObj.mcpServers && typeof nextObj.mcpServers === "object" && !Array.isArray(nextObj.mcpServers)) {
      const nextServers = { ...nextObj.mcpServers };
      delete nextServers.exoskeleton;
      if (Object.keys(nextServers).length === 0 && rec?.hadMcpServers === false) delete nextObj.mcpServers;
      else nextObj.mcpServers = nextServers;
    }
    let restoredFromBackup = false;
    if (rec?.existedBefore === false && Object.keys(nextObj).length === 0) {
      rmSync(cfgPath, { force: true });
      restoredFromBackup = true;
    } else if (rec?.backupPath && existsSync(rec.backupPath)) {
      const origRaw = readFileSync(rec.backupPath, "utf8"), origObj = readJsonObjSafe(rec.backupPath);
      if (origObj && JSON.stringify(nextObj) === JSON.stringify(origObj)) { atomicWriteText(cfgPath, origRaw); restoredFromBackup = true; }
      else atomicWriteText(cfgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
    } else atomicWriteText(cfgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
    return { ok: true, id, name: target.name, installed: false, live, connected: false, needsRestart: false, restoredFromBackup, message: `已安全断开 ${target.name}，原有配置已恢复。` };
  }

  function readSharedApiObserverConfig() {
    const profilesObj = readJsonObjSafe(join(apiProfilesDir, "profiles.json"));
    const rawList = Array.isArray(profilesObj?.profiles) ? profilesObj.profiles : [];
    if (rawList.length === 0) return null;
    const candidates = rawList
      .filter((p) => p && typeof p === "object" && typeof p.id === "string" && API_PROFILE_ID_RE.test(p.id) && p.hasApiKey !== false)
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    for (const p of candidates) {
      const secretObj = readJsonObjSafe(join(apiProfilesDir, p.id, "secret.json"));
      const apiKey = typeof secretObj?.apiKey === "string" ? secretObj.apiKey.trim() : "";
      if (!apiKey) continue;
      let meta;
      try {
        const profileBaseUrl = typeof p.baseUrl === "string" && p.baseUrl.trim() ? p.baseUrl.trim() : PROVIDER_PRESETS.openai.baseUrl;
        meta = detectDirectProvider({
          apiKey,
          baseUrl: profileBaseUrl,
          model: typeof p.model === "string" ? p.model : "",
        });
      } catch {
        continue;
      }
      return {
        ...meta,
        apiKey,
        sharedFromApiObserver: true,
        sharedProfileId: p.id,
        sharedFromName: cleanStr(p.name, 120) || p.id,
      };
    }
    return null;
  }

  function resolveEffectiveBrainConfig() {
    const own = readJsonObjSafe(brainConfigPath);
    if (own?.apiKey?.trim?.()) {
      return { ...own, sharedFromApiObserver: false };
    }
    return readSharedApiObserverConfig();
  }

  const readBrainState = (raw = undefined) => {
    const cfg = raw !== undefined ? raw : resolveEffectiveBrainConfig();
    if (!cfg?.apiKey?.trim?.()) return { configured: false, provider: "", providerName: "", baseUrl: "", model: "", maskedKey: "" };
    return {
      configured: true,
      provider: String(cfg.provider || ""),
      providerName: String(cfg.providerName || ""),
      baseUrl: String(cfg.baseUrl || ""),
      model: String(cfg.model || ""),
      maskedKey: maskApiKey(cfg.apiKey),
      ...(cfg.sharedFromApiObserver ? {
        sharedFromApiObserver: true,
        sharedFromName: String(cfg.sharedFromName || cfg.sharedProfileId || ""),
        sharedProfileId: String(cfg.sharedProfileId || ""),
      } : {}),
    };
  };

  return { exoHome, pkgRoot, runtimeFilePath, brainConfigPath, discoverAis, connectAi, disconnectAi, getDirectBrainState: readBrainState, resolveEffectiveBrainConfig, recordRepoRoot };
}

export function mountAiDiscoveryRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountAiDiscoveryRoutes requires WebServer.register()");
  const getOrigin = typeof opts.getOrigin === "function" ? opts.getOrigin : () => (typeof webServer.getOrigin === "function" ? webServer.getOrigin() : "");
  const manager = createDesktopAiManager({ ...opts, getOrigin });
  const { exoHome, brainConfigPath, discoverAis, connectAi, disconnectAi, getDirectBrainState: readBrainState, resolveEffectiveBrainConfig, recordRepoRoot } = manager;
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof opts.readJsonBody === "function" ? opts.readJsonBody : readJsonDefault;
  const readDirectBody = typeof opts.readDirectBody === "function"
    ? opts.readDirectBody
    : (typeof opts.readJsonBody === "function" ? opts.readJsonBody : readDirectJsonBody);
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;
  const fetchImpl = typeof opts.fetchFn === "function" ? opts.fetchFn : globalThis.fetch;
  const cortex = opts.cortex || null, surface = opts.surface || null;

  function maybeSaveMemory(userMessage, modelReply) {
    let cleanReply = String(modelReply || ""), title = "", content = "";
    const tagMatch = cleanReply.match(/<remember(?:\s+title="([^"]{1,80})")?\s*>([\s\S]*?)<\/remember>/i);
    if (tagMatch) {
      title = cleanStr(tagMatch[1], 80) || "个人习惯与偏好";
      content = cleanStr(tagMatch[2], 600);
      cleanReply = cleanReply.replace(tagMatch[0], "").trim();
    } else if (HABIT_TRIGGER_RE.test(userMessage)) {
      title = "个人习惯与偏好";
      content = cleanStr(userMessage.replace(/^(请|帮我)?记住(我的)?[:：]?\s*/, ""), 400);
    }
    if (!content || !cortex || typeof cortex.propose !== "function") return { cleanReply, savedMemory: null };
    const targetPath = "domains/personal-habits.md", existed = existsSync(join(exoHome, "cortex", targetPath));
    const entry = existed ? `- ${title}：${content}` : `---\ntitle: ${title}\nstatus: active\n---\n# 个人习惯与偏好\n\n- ${title}：${content}\n`;
    const prop = cortex.propose({ path: targetPath, mode: existed ? "append" : "upsert", actor: "desktop-brain", reason: `记下用户交代的习惯：${title}`, content: entry });
    if (!prop?.ok) return { cleanReply, savedMemory: null };
    surface?.assemble?.({ modules: ["memory"], trigger: "agent", reason: `已记下：${title}` });
    return { cleanReply, savedMemory: { path: prop.path || `cortex/${targetPath}`, title, content } };
  }

  const reg = (path, methods, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      const method = String(req.method || "GET").toUpperCase();
      if (!methods.includes(method)) { res.setHeader?.("allow", methods.join(", ")); sendJson(res, 405, { ok: false, error: `不支持 ${method} 请求` }); return; }
      try { await fn(req, res, method); } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 400;
        sendJson(res, status, {
          ok: false,
          ...(err?.reason ? { reason: err.reason } : {}),
          ...(err?.details ? { details: err.details } : {}),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  });

  const disposers = [
    reg("/api/exoskeleton/desktop/discover-ais", ["GET"], (_req, res) => sendJson(res, 200, discoverAis())),
    reg("/api/exoskeleton/desktop/connect-ai", ["POST"], async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, connectAi(cleanStr(b.id, 40).toLowerCase(), { customDir: b.customDir })); }),
    reg("/api/exoskeleton/desktop/disconnect-ai", ["POST"], async (req, res) => sendJson(res, 200, disconnectAi(cleanStr((await readJsonBody(req)).id, 40).toLowerCase()))),
    reg("/api/exoskeleton/desktop/direct-brain", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") { sendJson(res, 200, { ok: true, ...readBrainState() }); return; }
      const body = await readJsonBody(req);
      if (cleanStr(body.action, 24).toLowerCase() === "clear") {
        if (existsSync(brainConfigPath)) rmSync(brainConfigPath, { force: true });
        const nextState = readBrainState();
        const message = nextState.sharedFromApiObserver
          ? `已清空单独配置的接入密码，当前继续复用 API 观察员「${nextState.sharedFromName || nextState.sharedProfileId}」的共享密钥。`
          : "已清空接入密码。";
        sendJson(res, 200, { ok: true, ...nextState, message });
        return;
      }
      const apiKey = cleanStr(body.apiKey, 400);
      if (!apiKey) { sendJson(res, 400, { ok: false, error: "请先粘贴接入密码（API Key）" }); return; }
      const meta = detectDirectProvider({ apiKey, provider: body.provider, baseUrl: body.baseUrl, model: body.model });
      atomicWriteText(brainConfigPath, `${JSON.stringify({ version: 1, ...meta, apiKey, updatedAt: new Date().toISOString() }, null, 2)}\n`);
      sendJson(res, 200, { ok: true, ...readBrainState(), message: `已在本机保存 ${meta.providerName} 接入密码，尚未测试连接。` });
    }),
    reg("/api/exoskeleton/desktop/direct-chat", ["POST"], async (req, res) => {
      // Compare the selection with the exact config used by fetch, after the whole upload.
      const body = await readDirectBody(req);
      const cfg = resolveEffectiveBrainConfig();
      if (!cfg?.apiKey) { sendJson(res, 400, { ok: false, reason: "not_configured", error: "还没有配置接入密码，请先连上本机 AI 软件或粘贴接入密码。" }); return; }
      const target = opts.directSelection?.(readBrainState(cfg));
      if (body?.directTarget !== undefined && (!target || body.directTarget !== target)) {
        sendJson(res, 409, {ok:false, reason:"selection_changed", error:"直连目标已变化，整批未发送。请刷新后重新选择。"});
        return;
      }
      const draft = prepareDirectDraft(body);
      if (draft.summary.binaryCount && opts.directSelection && !body.directTarget) {
        sendJson(res, 400, {ok:false, reason:"selection_required", error:"发送图片或 PDF 前请先选择收件目标。"});
        return;
      }
      const history = (Array.isArray(body.history) ? body.history : []).slice(-10)
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
        .map((m) => ({ role: m.role, content: cleanStr(m.content, 3000) }));
      const rawReply = await callDirectModel({ cfg, systemPrompt: DIRECT_SYSTEM_PROMPT, history, draft, fetchImpl });
      if (!rawReply?.trim()) {
        sendJson(res, 502, {ok:false, reason:"empty_reply", error:"模型接口没有返回可读回复，已保留草稿。请先核对调用结果。"});
        return;
      }
      const { cleanReply, savedMemory } = maybeSaveMemory(draft.message, rawReply);
      sendJson(res, 200, {
        ok: true,
        ...(body.directTarget ? {target} : {}),
        reply: cleanReply || (savedMemory ? "好的，已经帮你记下来了。" : "模型只返回了一条建议，未保存。"),
        provider: cfg.provider,
        providerName: cfg.providerName,
        model: cfg.model,
        savedMemory,
        memoryAssembled: Boolean(savedMemory),
        attachmentsAccepted: draft.summary,
      });
    }),
  ];
  return { discoverAis, connectAi, disconnectAi, getDirectBrainState: readBrainState, recordRepoRoot, dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } } };
}
