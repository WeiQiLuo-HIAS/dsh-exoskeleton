#!/usr/bin/env node
/** Publish a signed ShellMind update locally. No network or signing keys. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { createMobileUpdate, hashApk, maxApkBytes, minVersionCode, packageName, readRelease, releaseDir } from "../daemon/mobile-update.mjs";
const exec = promisify(execFile);
const need = (ok, err) => { if (!ok) throw Error(err); };
const fileInfo = async path => {
  const stat = await lstat(path);
  need(stat.isFile() && stat.size > 0 && stat.size <= maxApkBytes, "需要不超过 256 MiB 的普通 APK 文件。");
  const handle = await open(path, "r");
  try { return { sha256: await hashApk(handle), size: stat.size }; }
  finally { await handle.close(); }
};
async function androidTools() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  need(sdk, "请指定 ANDROID_HOME。");
  const root = join(sdk, "build-tools");
  const versions = (await readdir(root)).filter(v => /^\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const exe = process.platform === "win32" ? ".exe" : "";
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java" + exe) : "java" + exe;
  for (const version of versions) {
    const aapt = join(root, version, "aapt" + exe), jar = join(root, version, "lib", "apksigner.jar");
    try { if ((await lstat(aapt)).isFile() && (await lstat(jar)).isFile()) return { aapt, jar, java }; }
    catch { /* try the next stable build tools */ }
  }
  throw Error("需要 Android SDK Build Tools 的 aapt 和 apksigner。");
}
async function inspect(path, tools) {
  const info = await fileInfo(path);
  const opts = { windowsHide: true, timeout: 90000, maxBuffer: 4 * 1024 * 1024 };
  const badging = (await exec(tools.aapt, ["dump", "badging", path], opts)).stdout;
  const pkg = badging.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m);
  const abis = [...(badging.match(/^native-code:(.*)$/m)?.[1] || "").matchAll(/'([^']+)'/g)].map(m => m[1]);
  need(pkg?.[1] === packageName && /^[0-9][a-zA-Z0-9.+_-]{0,62}$/.test(pkg[3]), "需要有效的 ShellMind 版本。");
  const verify = await exec(tools.java, ["-jar", tools.jar, "verify", "--print-certs", path], opts);
  const certificates = Array.from(verify.stdout.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})\s*$/gmi));
  need(certificates.length === 1, "需要与原版一致的唯一有效签名。");
  need((await fileInfo(path)).sha256 === info.sha256, "校验时文件发生变化。");
  return { packageName, versionCode: Number(pkg[2]), versionName: pkg[3], certificateSha256: certificates[0][1].toLowerCase(),
    signatureVerified: true, abis, ...info };
}
const APK_SHA_RE = /^[0-9a-f]{64}\.apk$/i;
export async function pruneOldApks(dir, { currentSha256, previousSha256 = "", keepCount = 2 } = {}) {
  const keep = new Set();
  if (currentSha256) keep.add(`${currentSha256.toLowerCase()}.apk`);
  if (previousSha256) keep.add(`${previousSha256.toLowerCase()}.apk`);
  const entries = [];
  for (const name of await readdir(dir)) {
    if (!APK_SHA_RE.test(name)) continue;
    const lower = name.toLowerCase();
    try {
      const st = await lstat(join(dir, name));
      if (!st.isFile()) continue;
      entries.push({ name, lower, mtimeMs: st.mtimeMs || 0 });
    } catch { /* ignore disappearing file */ }
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  for (const e of entries) {
    if (keep.size >= keepCount) break;
    keep.add(e.lower);
  }
  const removed = [];
  for (const e of entries) {
    if (keep.has(e.lower)) continue;
    try {
      await unlink(join(dir, e.name));
      removed.push(e.name);
    } catch { /* best-effort cleanup */ }
  }
  return removed;
}
async function publish() {
  const { values: v } = parseArgs({ options: {
    home: { type: "string" }, baseline: { type: "string" }, apk: { type: "string" },
    notes: { type: "string", default: "" }, help: { type: "boolean" },
    "first-upgrade": { type: "string" },
  } });
  if (v.help) { console.log("node scripts/publish-mobile-update.mjs --baseline 已装版本.apk --apk 新版.apk [--home 中枢数据目录] [--notes 更新说明] [--first-upgrade arm64-v8a|x86_64]"); return; }
  need(v.apk && v.baseline && v.notes.length <= 1200, "需要指定旧版和新版，说明不超过 1200 字。");
  const first = v["first-upgrade"];
  need(first === undefined || ["arm64-v8a", "x86_64"].includes(first), "需要明确的首次升级架构。");
  const base = resolve(v.home || join(homedir(), ".exoskeleton"));
  const home = first ? join(base, "first-upgrade") : base, dir = releaseDir(home);
  const tools = await androidTools();
  const old = await inspect(resolve(v.baseline), tools);
  await mkdir(home, { recursive: true, mode: 0o700 });
  for (const folder of [join(home, "releases"), dir]) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    need((await lstat(folder)).isDirectory(), "发布目录不得是链接。");
  }
  const lock = join(dir, "publish.lock");
  const nonce = randomUUID(), tmp = join(dir, nonce + ".apk"), tmpMeta = join(dir, nonce + ".json");
  const guard = await open(lock, "wx", 0o600);
  try {
    await fileInfo(resolve(v.apk));
    await copyFile(resolve(v.apk), tmp, constants.COPYFILE_EXCL);
    const fresh = await inspect(tmp, tools);
    if (first) {
      need(fresh.abis.length === 1 && fresh.abis[0] === first, "首次升级包必须与指定架构完全一致。");
      need(fresh.size <= 12 * 1024 * 1024, "首次升级包超过旧版加密传输上限。");
    } else {
      need(fresh.abis.includes("arm64-v8a") && fresh.abis.includes("x86_64"), "常规发布需提供通用包。");
    }
    need(fresh.certificateSha256 === old.certificateSha256, "新版签名与已安装基线不一致。");
    need(fresh.versionCode > old.versionCode && fresh.versionCode >= minVersionCode, "版本号必须高于已安装版本。");
    let previous;
    try { previous = await readRelease(home); }
    catch (err) { if (err.code !== "ENOENT") throw err; }
    if (previous) {
      need(previous.certificateSha256 === fresh.certificateSha256, "不得替换当前签名。");
      need(fresh.versionCode > previous.versionCode || (fresh.versionCode === previous.versionCode &&
        fresh.sha256 === previous.sha256), "不能降级或用同一版本号发布不同文件。");
    }
    const file = join(dir, fresh.sha256 + ".apk");
    try {
      const existing = await lstat(file);
      need(existing.isFile() && existing.nlink === 1 && (await fileInfo(file)).sha256 === fresh.sha256, "既有发布文件与登记不符。");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      await rename(tmp, file);
    }
    const data = { ...fresh, notes: v.notes, publishedAt: new Date().toISOString() };
    need(Buffer.byteLength(JSON.stringify(data)) <= 8192, "说明过长。");
    await writeFile(tmpMeta, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await rename(tmpMeta, join(dir, "current.json"));
    const result = await createMobileUpdate({ exoHome: home }).run({ action: "check" });
    need(result.ok && result.sha256 === fresh.sha256, "未通过发布后回读。");
    await pruneOldApks(dir, {
      currentSha256: fresh.sha256,
      previousSha256: previous?.sha256 || "",
      keepCount: 2,
    });
    console.log(JSON.stringify(result));
  } finally {
    await guard.close();
    for (const f of [tmp, tmpMeta, lock]) await unlink(f).catch(() => {});
  }
}
const isDirectRun = Boolean(
  process.argv[1]
  && resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase(),
);
if (isDirectRun) {
  publish().catch(err => {
    console.error(err.cmd ? "Android 签名或安装包信息核验失败。" : err.message);
    process.exitCode = 1;
  });
}
