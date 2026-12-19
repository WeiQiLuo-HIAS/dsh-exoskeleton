/**
 * First-class local host discovery, offline DSH installer/uninstaller,
 * customDir resolution, and zero-network local endpoint prompt builder
 * (`daemon/dsh-installer.mjs`). Pure Node ESM, zero external dependencies.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const REQUIRED_PKG_FILES = ["package.json", join("loader", "index.js"), join("dist", "kernel.mjs"), "cordis.patch.yml"];
const FALLBACK_COPY_SKIP = new Set([".git", ".shots", ".vscode", "apps", "node_modules", "ui-src"]);

const isObj = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v));
export function readJsonObjSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try { const p = JSON.parse(readFileSync(filePath, "utf8")); return isObj(p) ? p : null; } catch { return null; }
}
export function atomicWriteText(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, text, "utf8");
  try { renameSync(tmp, filePath); } catch { try { writeFileSync(filePath, text, "utf8"); } finally { try { rmSync(tmp, { force: true }); } catch {} } }
}
export function copyDirFiltered(srcDir, dstDir, skipSet = FALLBACK_COPY_SKIP) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (skipSet.has(entry.name)) continue;
    const from = join(srcDir, entry.name), to = join(dstDir, entry.name);
    if (entry.isDirectory()) copyDirFiltered(from, to, skipSet);
    else if (entry.isFile()) copyFileSync(from, to);
  }
}

function removeLinkOrDirSafe(targetPath) {
  let st = null;
  try { st = lstatSync(targetPath); } catch { return; }
  if (st.isSymbolicLink()) {
    try { unlinkSync(targetPath); return; } catch {}
    try { rmdirSync(targetPath); return; } catch {}
    rmSync(targetPath, { force: true });
    return;
  }
  rmSync(targetPath, { recursive: true, force: true });
}

function copyPkgFallback(srcDir, dstDir) { copyDirFiltered(srcDir, dstDir, FALLBACK_COPY_SKIP); }

export function findDshProfileDir(dshDir) {
  if (!dshDir || !existsSync(dshDir)) return "";
  const profilesDir = join(dshDir, "profiles");
  const desktopDir = join(profilesDir, "desktop");
  if (existsSync(join(desktopDir, "package.json"))) return desktopDir;
  if (!existsSync(profilesDir)) return "";
  try {
    const names = readdirSync(profilesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const candidate = join(profilesDir, name);
      if (existsSync(join(candidate, "package.json"))) return candidate;
    }
  } catch {}
  return "";
}

export function resolveDshCustomProfileDir(customDir) {
  const clean = typeof customDir === "string" ? customDir.trim() : "";
  if (!clean) return "";
  const resolved = resolve(clean);
  if (!existsSync(resolved)) throw new Error(`找不到你填写的目录：${resolved}`);
  try {
    if (statSync(resolved).isFile() && basename(resolved).toLowerCase() === "package.json") return dirname(resolved);
  } catch {}
  if (existsSync(join(resolved, "package.json"))) return resolved;
  const nested = findDshProfileDir(resolved);
  if (nested) return nested;
  throw new Error("你填写的目录里没有找到 DSH 配置文件（package.json），请填写 .dsh 目录或 profiles/desktop 目录。");
}

export function resolveAntigravityTargetDir(customDir, defaultTargetDir) {
  const clean = typeof customDir === "string" ? customDir.trim() : "";
  if (!clean) return defaultTargetDir;
  const resolved = resolve(clean);
  if (!existsSync(resolved)) throw new Error(`找不到你填写的目录：${resolved}`);
  const base = basename(resolved).toLowerCase();
  if (base === "exoskeleton-shell") return resolved;
  if (existsSync(join(resolved, "plugins"))) return join(resolved, "plugins", "exoskeleton-shell");
  if (existsSync(join(resolved, "config", "plugins"))) return join(resolved, "config", "plugins", "exoskeleton-shell");
  return join(resolved, "exoskeleton-shell");
}

export function isDshPluginInstalled(dshDir, explicitProfileDir = "") {
  const profileDir = explicitProfileDir || findDshProfileDir(dshDir);
  if (!profileDir) return false;
  const pkg = readJsonObjSafe(join(profileDir, "package.json"));
  if (!pkg || !isObj(pkg.dependencies)) return false;
  const dep = pkg.dependencies["dsh-exoskeleton"];
  if (typeof dep !== "string" || !dep.trim()) return false;
  const bundles = pkg?.dsh?.profile?.bundles;
  if (!Array.isArray(bundles) || !bundles.includes("dsh-exoskeleton")) return false;
  const modDir = join(profileDir, "node_modules", "dsh-exoskeleton");
  return existsSync(join(modDir, "package.json")) && existsSync(join(modDir, "loader", "index.js"));
}

export function detectDshInstallation({ homeDir, appDataDir = "", localAppDataDir = "", env = {}, savedProfileDir = "" }) {
  const envHome = typeof env?.DSH_HOME === "string" && env.DSH_HOME.trim() ? resolve(env.DSH_HOME.trim()) : "";
  const defaultDsh = join(homeDir, ".dsh");
  const dataCandidates = [envHome, defaultDsh].filter(Boolean);
  const appCandidates = [
    appDataDir ? join(appDataDir, "DeepSeek Harness") : "",
    localAppDataDir ? join(localAppDataDir, "DeepSeek Harness") : "",
    localAppDataDir ? join(localAppDataDir, "Programs", "DeepSeek Harness") : "",
  ].filter(Boolean);

  let profileDir = savedProfileDir && existsSync(join(savedProfileDir, "package.json")) ? savedProfileDir : "";
  let dshDir = "";
  for (const dir of [...dataCandidates, ...appCandidates]) {
    if (!existsSync(dir)) continue;
    if (!dshDir && dataCandidates.includes(dir)) dshDir = dir;
    if (!profileDir) {
      const found = findDshProfileDir(dir);
      if (found) { profileDir = found; if (!dshDir) dshDir = dir; }
    }
  }
  const detected = Boolean(profileDir || dataCandidates.some((d) => existsSync(d)) || appCandidates.some((d) => existsSync(d)));
  const resolvedDshDir = dshDir || envHome || defaultDsh;
  return {
    detected,
    dshDir: resolvedDshDir,
    profileDir,
    configPath: profileDir ? join(profileDir, "package.json") : resolvedDshDir,
    canAutoConnect: Boolean(profileDir),
    installed: isDshPluginInstalled(resolvedDshDir, profileDir),
  };
}

export function detectAntigravityInstallation({ homeDir, appDataDir = "", localAppDataDir = "", savedTargetDir = "" }) {
  const pluginsDir = join(homeDir, ".gemini", "config", "plugins");
  const defaultTarget = join(pluginsDir, "exoskeleton-shell");
  const targetDir = savedTargetDir && existsSync(join(savedTargetDir, "plugin.json")) ? savedTargetDir : defaultTarget;
  const candidates = [
    pluginsDir,
    join(homeDir, ".gemini", "antigravity"),
    appDataDir ? join(appDataDir, "Antigravity") : "",
    localAppDataDir ? join(localAppDataDir, "Antigravity") : "",
    localAppDataDir ? join(localAppDataDir, "Programs", "Antigravity") : "",
  ].filter(Boolean);
  const detected = Boolean(existsSync(join(targetDir, "plugin.json")) || candidates.some((d) => existsSync(d)));
  return {
    detected,
    targetDir,
    installed: existsSync(join(targetDir, "plugin.json")),
    canAutoConnect: true,
  };
}

export function buildLocalEndpointInfo({ origin = "", runtimeFilePath = "", pkgRoot = "" } = {}) {
  const cleanOrigin = String(origin || "").trim().replace(/\/+$/, "");
  const resolvedPkg = resolve(String(pkgRoot || ""));
  const resolvedRuntime = resolve(String(runtimeFilePath || ""));
  const adapterSpecUrl = cleanOrigin ? `${cleanOrigin}/api/workbench-v2/adapter-spec` : "";
  const mcpHttpUrl = cleanOrigin ? `${cleanOrigin}/api/exoskeleton/mcp` : "";
  const agentsGuidePath = join(resolvedPkg, "AGENTS.md");
  const adapterKitPath = join(resolvedPkg, "shells", "ADAPTER_KIT.md");
  const academicKitPath = join(resolvedPkg, "shells", "ACADEMIC_WRITING_KIT.md");
  const endpointLine = cleanOrigin
    ? `本机核心地址：${cleanOrigin}（能力说明：${adapterSpecUrl}，MCP 接口：${mcpHttpUrl}）`
    : "本机核心地址：请读取下方 runtime.json 里的 origin 字段";
  const universalAgentPrompt = [
    "请帮我把我当前正在用的这个 AI 软件接入本机已经运行好的桌面外骨骼核心。不要去访问 GitHub，直接读我电脑里的这几个本地文件与本机地址：",
    `1. ${endpointLine}`,
    `2. 本机运行状态文件：${resolvedRuntime}`,
    `3. 本机协作总指南：${agentsGuidePath}`,
    `4. 接入教具：${adapterKitPath}`,
    `5. 论文与报告去 AI 味儿教具：${academicKitPath}`,
    "请按本地教具把我当前用的 AI 软件接通本机外骨骼核心并完成自检；接好后用大白话带我上手，也可以直接帮我用内置的论文去 AI 味儿教具改稿。",
  ].join("\n");
  return {
    origin: cleanOrigin,
    runtimeFilePath: resolvedRuntime,
    adapterSpecUrl,
    mcpHttpUrl,
    pkgRoot: resolvedPkg,
    agentsGuidePath,
    adapterKitPath,
    academicKitPath,
    universalAgentPrompt,
  };
}

export function assertValidExoskeletonPkgRoot(pkgRoot) {
  const root = resolve(String(pkgRoot || ""));
  const missing = REQUIRED_PKG_FILES.filter((rel) => !existsSync(join(root, rel)));
  if (missing.length > 0) throw new Error(`当前外骨骼程序包缺少关键文件（${missing.join("、")}），未改动你的 DSH 配置。`);
  return root;
}

export function installDshPlugin({ dshDir, customDir = "", pkgRoot, platform = process.platform, tsTag, saveBackupRecord, atomicWriteText }) {
  const validRoot = assertValidExoskeletonPkgRoot(pkgRoot);
  const profileDir = customDir ? resolveDshCustomProfileDir(customDir) : findDshProfileDir(dshDir);
  if (!profileDir) throw new Error("未找到 DSH 的配置目录（~/.dsh/profiles/desktop/package.json），请先打开一次 DSH 或手动指定目录。");
  const pkgPath = join(profileDir, "package.json"), rawOrig = readFileSync(pkgPath, "utf8");
  let existingObj;
  try {
    const parsed = rawOrig.trim() ? JSON.parse(rawOrig) : {};
    if (!isObj(parsed)) throw new Error("not-object");
    existingObj = parsed;
  } catch {
    throw new Error("DSH 原有配置文件格式异常，为避免损坏未作改动。");
  }

  const backupPath = join(profileDir, `package.json.exo-backup-${tsTag}.json`);
  atomicWriteText(backupPath, rawOrig);

  const nmDir = join(profileDir, "node_modules"), linkPath = join(nmDir, "dsh-exoskeleton");
  mkdirSync(nmDir, { recursive: true });
  removeLinkOrDirSafe(linkPath);

  let targetDir = validRoot;
  const linkType = platform === "win32" ? "junction" : "dir";
  try {
    symlinkSync(targetDir, linkPath, linkType);
  } catch {
    const fallbackDir = join(dshDir, "plugins", "dsh-exoskeleton");
    removeLinkOrDirSafe(fallbackDir);
    copyPkgFallback(validRoot, fallbackDir);
    targetDir = resolve(fallbackDir);
    try { symlinkSync(targetDir, linkPath, linkType); } catch { copyPkgFallback(targetDir, linkPath); }
  }

  for (const rel of REQUIRED_PKG_FILES) {
    if (!existsSync(join(linkPath, rel))) throw new Error(`装入 DSH 后的插件目录缺少 ${rel}，请检查本机目录权限后重试。`);
  }

  const hadDependencies = Object.prototype.hasOwnProperty.call(existingObj, "dependencies");
  const hadDsh = Object.prototype.hasOwnProperty.call(existingObj, "dsh");
  const prevDeps = isObj(existingObj.dependencies) ? { ...existingObj.dependencies } : {};
  prevDeps["dsh-exoskeleton"] = `link:${targetDir.replace(/\\/g, "/")}`;
  const prevDsh = isObj(existingObj.dsh) ? { ...existingObj.dsh } : {};
  const prevProfile = isObj(prevDsh.profile) ? { ...prevDsh.profile } : {};
  const prevBundles = Array.isArray(prevProfile.bundles) ? [...prevProfile.bundles] : [];
  if (!prevBundles.includes("dsh-exoskeleton")) prevBundles.push("dsh-exoskeleton");

  const nextObj = { ...existingObj, dependencies: prevDeps, dsh: { ...prevDsh, profile: { ...prevProfile, bundles: prevBundles } } };
  atomicWriteText(pkgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
  saveBackupRecord?.("dsh", { id: "dsh", configPath: pkgPath, profileDir, linkPath, targetDir, backupPath, existedBefore: true, hadDependencies, hadDsh });
  return { configPath: pkgPath, profileDir, linkPath, targetDir, backupPath };
}

export function uninstallDshPlugin({ dshDir, rec = null, atomicWriteText }) {
  const profileDir = (rec?.profileDir && existsSync(rec.profileDir)) ? rec.profileDir : findDshProfileDir(dshDir);
  if (!profileDir) return { restoredFromBackup: false, configPath: dshDir };

  removeLinkOrDirSafe(join(profileDir, "node_modules", "dsh-exoskeleton"));
  const pkgPath = join(profileDir, "package.json");
  if (!existsSync(pkgPath)) return { restoredFromBackup: false, configPath: pkgPath };
  const curObj = readJsonObjSafe(pkgPath);
  if (!curObj) throw new Error("DSH 配置文件格式异常，未自动改动。");

  const nextObj = { ...curObj };
  if (isObj(nextObj.dependencies)) {
    const nextDeps = { ...nextObj.dependencies };
    delete nextDeps["dsh-exoskeleton"];
    if (Object.keys(nextDeps).length === 0 && rec?.hadDependencies === false) delete nextObj.dependencies;
    else nextObj.dependencies = nextDeps;
  }
  if (isObj(nextObj.dsh)) {
    const nextDsh = { ...nextObj.dsh };
    if (isObj(nextDsh.profile)) {
      const nextProfile = { ...nextDsh.profile };
      if (Array.isArray(nextProfile.bundles)) nextProfile.bundles = nextProfile.bundles.filter((b) => b !== "dsh-exoskeleton");
      nextDsh.profile = nextProfile;
    }
    nextObj.dsh = nextDsh;
  }

  let restoredFromBackup = false;
  if (rec?.backupPath && existsSync(rec.backupPath)) {
    const origRaw = readFileSync(rec.backupPath, "utf8"), origObj = readJsonObjSafe(rec.backupPath);
    if (origObj && JSON.stringify(nextObj) === JSON.stringify(origObj)) { atomicWriteText(pkgPath, origRaw); restoredFromBackup = true; }
    else atomicWriteText(pkgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
  } else {
    atomicWriteText(pkgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
  }
  return { restoredFromBackup, configPath: pkgPath };
}
