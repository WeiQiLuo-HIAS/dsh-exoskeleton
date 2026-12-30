/** Read-only companion to scripts/publish-mobile-update.mjs + verified broadcast & ADB silent push. No user supplied APK path or URL. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, open, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { findProbeAdbBinary, parseAdbDevicesOutput } from "./env-probe.mjs";

export const packageName = "io.github.shellmind";
export const minVersionCode = 36;
export const maxApkBytes = 256 * 1024 * 1024;
export const UPDATE_DOWNLOAD_ROUTE = "/api/exoskeleton/mobile/update";
export const releaseDir = home => join(home, "releases", "mobile");
const validHash = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const SAFE_SERIAL_RE = /^[a-zA-Z0-9._:-]{1,96}$/;
const integer = Number.isSafeInteger;
const error = (status, message) => ({ ok: false, status, error: message });
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join(".");
const requireValid = condition => { if (!condition) throw Error("更新文件已变化，请重新发布。"); };

export async function hashApk(handle) {
  const hash = createHash("sha256");
  const block = Buffer.allocUnsafe(256 * 1024);
  let offset = 0;
  while (offset <= maxApkBytes) {
    const { bytesRead } = await handle.read(block, 0, block.length, offset);
    if (!bytesRead) return hash.digest("hex");
    hash.update(block.subarray(0, bytesRead));
    offset += bytesRead;
  }
  throw Error("安装包超出大小限制。");
}

export async function readRelease(home) {
  requireValid(isAbsolute(home));
  const dir = releaseDir(home);
  for (const d of [join(home, "releases"), dir]) requireValid((await lstat(d)).isDirectory());
  const manifest = join(dir, "current.json");
  const stat = await lstat(manifest);
  requireValid(stat.isFile() && stat.nlink === 1 && stat.size <= 8192);
  const data = JSON.parse(await readFile(manifest, "utf8"));
  const { versionCode, versionName, sha256, size, notes, certificateSha256 } = data;
  requireValid(data.packageName === packageName && integer(versionCode) && versionCode >= minVersionCode &&
    typeof versionName === "string" && /^[0-9][a-zA-Z0-9.+_-]{0,62}$/.test(versionName) &&
    validHash(sha256) && validHash(certificateSha256) && data.signatureVerified === true &&
    integer(size) && size > 0 && size <= maxApkBytes && typeof notes === "string" && notes.length <= 1200);
  return { packageName, versionCode, versionName, sha256, size, notes, certificateSha256,
    abis: data.abis, publishedAt: data.publishedAt };
}

export function buildUpdateAvailablePayload(release, extra = {}) {
  return {
    event: "update_available",
    packageName: release.packageName || packageName,
    versionCode: release.versionCode,
    versionName: release.versionName,
    downloadRoute: UPDATE_DOWNLOAD_ROUTE,
    sha256: release.sha256,
    size: release.size,
    notes: typeof release.notes === "string" ? release.notes : "",
    publishedAt: typeof extra.publishedAt === "string" && extra.publishedAt
      ? extra.publishedAt
      : (typeof release.publishedAt === "string" && release.publishedAt ? release.publishedAt : new Date().toISOString()),
  };
}

function defaultAdbExec(bin, args, timeoutMs = 60_000) {
  return new Promise((resolveExec) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolveExec({
        ok: !err,
        code: typeof err?.code === "number" ? err.code : (err ? 1 : 0),
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
        error: err ? String(err.message || err) : "",
      });
    });
  });
}

/**
 * Push a verified, locally registered ShellMind APK via ADB (`adb install -r`) and optionally
 * relaunch ShellMind automatically. Never accepts arbitrary caller-provided APK file paths.
 */
export async function pushVerifiedUpdateViaAdb({
  exoHome,
  preferLite = true,
  serial = "",
  launchApp = true,
  adbPath = "",
  execFn = defaultAdbExec,
  env = process.env,
} = {}) {
  const reqSerial = typeof serial === "string" ? serial.trim() : "";
  if (reqSerial && !SAFE_SERIAL_RE.test(reqSerial)) {
    return { ok: false, status: 400, reason: "invalid_serial", error: "ADB 设备序列号格式无效。" };
  }
  if (typeof exoHome !== "string" || !isAbsolute(exoHome)) {
    return { ok: false, status: 400, reason: "invalid_exo_home", error: "缺少有效的外骨骼数据目录。" };
  }

  // Strictly verify the published release & APK SHA-256 on disk before invoking ADB
  let snap;
  try {
    const updater = createMobileUpdate({ exoHome, preferLite });
    snap = await updater.snapshot();
  } catch (e) {
    const status = e?.code === "ENOENT" ? 404 : 409;
    return {
      ok: false,
      status,
      reason: status === 404 ? "no_release_published" : "release_verification_failed",
      error: status === 404 ? "电脑尚未发布已签名的 ShellMind 更新包。" : "已发布安装包完整性核验未通过，拒绝推送安装。",
    };
  }

  const adb = typeof adbPath === "string" && adbPath.trim() ? adbPath.trim() : findProbeAdbBinary(env);
  const listRes = await execFn(adb, ["devices"], 5000);
  if (!listRes.ok && /ENOENT|not recognized|not found/i.test(`${listRes.error} ${listRes.stderr}`)) {
    return { ok: false, status: 503, reason: "adb_missing", error: "本机未找到 adb 工具，请确认已安装 Android platform-tools。" };
  }

  const devices = parseAdbDevicesOutput(listRes.stdout);
  const authorized = devices.filter((d) => d.authorized);
  const unauthorized = devices.filter((d) => d.state === "unauthorized");

  let target;
  if (reqSerial) {
    target = authorized.find((d) => d.serial === reqSerial) || null;
    if (!target) {
      const unauthMatch = unauthorized.find((d) => d.serial === reqSerial);
      if (unauthMatch) {
        return {
          ok: false,
          status: 409,
          reason: "adb_unauthorized",
          serial: reqSerial,
          error: `设备 ${reqSerial} 尚未授权 USB/无线调试，请在手机屏幕点击允许后重试。`,
        };
      }
      return {
        ok: false,
        status: 404,
        reason: "adb_device_not_found",
        serial: reqSerial,
        devices,
        error: `未找到在线且已授权的 ADB 设备：${reqSerial}。`,
      };
    }
  } else {
    target = authorized.find((d) => d.isUsb) || authorized[0] || null;
    if (!target) {
      if (unauthorized.length > 0) {
        return {
          ok: false,
          status: 409,
          reason: "adb_unauthorized",
          serial: unauthorized[0].serial,
          devices,
          error: "检测到 ADB 手机但尚未点击允许调试授权，请在手机上同意后重试。",
        };
      }
      return {
        ok: false,
        status: 404,
        reason: "no_adb_device",
        devices,
        error: "当前未检测到在线的 USB 或无线 ADB 真机。",
      };
    }
  }

  const installRes = await execFn(adb, ["-s", target.serial, "install", "-r", snap.file], 90_000);
  const combinedInstallOut = `${installRes.stdout}\n${installRes.stderr}`.trim();
  const installSucceeded = installRes.ok && (
    /\bSuccess\b/i.test(combinedInstallOut) || !/\bFailure\b/i.test(combinedInstallOut)
  );
  if (!installSucceeded) {
    return {
      ok: false,
      status: 500,
      reason: "adb_install_failed",
      serial: target.serial,
      transport: target.transport,
      error: `ADB 静默覆盖安装失败：${combinedInstallOut.slice(0, 260) || installRes.error || "未知错误"}`,
    };
  }

  let launched = false;
  let launchOutput = "";
  if (launchApp !== false) {
    const monkeyRes = await execFn(
      adb,
      ["-s", target.serial, "shell", "monkey", "-p", packageName, "-c", "android.intent.category.LAUNCHER", "1"],
      10_000,
    );
    launchOutput = `${monkeyRes.stdout} ${monkeyRes.stderr}`.trim().slice(0, 200);
    launched = Boolean(monkeyRes.ok && !/No activities found/i.test(launchOutput));
  }

  return {
    ok: true,
    status: "installed",
    serial: target.serial,
    transport: target.transport,
    isUsb: target.isUsb,
    launched,
    ...(launchOutput ? { launchOutput } : {}),
    installOutput: combinedInstallOut.slice(0, 260),
    release: {
      packageName: snap.release.packageName,
      versionCode: snap.release.versionCode,
      versionName: snap.release.versionName,
      sha256: snap.release.sha256,
      size: snap.release.size,
      notes: snap.release.notes || "",
    },
  };
}

export function createMobileUpdate({ exoHome, preferLite = false, onPublish } = {}) {
  const publishListeners = new Set();
  if (typeof onPublish === "function") publishListeners.add(onPublish);

  function createChannel(channelHome) {
    let checked, checking;
    async function snapshot() {
      const { certificateSha256, abis, publishedAt, ...release } = await readRelease(channelHome);
      const file = join(releaseDir(channelHome), release.sha256 + ".apk");
      const stat = await lstat(file);
      requireValid(stat.isFile() && stat.nlink === 1 && stat.size === release.size);
      const key = release.sha256 + ":" + stamp(stat);
      if (checked !== key) {
        if (checking?.key !== key) {
          const job = (async () => {
            const handle = await open(file, "r");
            try {
              requireValid(stamp(await handle.stat()) === stamp(stat));
              requireValid(await hashApk(handle) === release.sha256);
              requireValid(stamp(await handle.stat()) === stamp(stat));
              checked = key;
            } finally { await handle.close(); }
          })();
          checking = { key, job };
        }
        const pending = checking;
        try { await pending.job; }
        finally { if (pending === checking) checking = undefined; }
      }
      return { release, file, stat, certificateSha256, abis, publishedAt };
    }
    return { snapshot };
  }
  const mainChannel = createChannel(exoHome);
  const liteChannel = preferLite ? createChannel(join(exoHome, "first-upgrade")) : null;
  async function resolveSnapshots() {
    let main = null, mainErr = null;
    try { main = await mainChannel.snapshot(); } catch (e) { mainErr = e; }
    let lite = null;
    if (liteChannel) {
      try {
        const candidate = await liteChannel.snapshot();
        const sameCertOrStandalone = !main || (
          candidate.certificateSha256 === main.certificateSha256
          && candidate.release.versionCode >= main.release.versionCode
          && candidate.release.size < main.release.size
        );
        if (sameCertOrStandalone) lite = candidate;
      } catch { /* lite channel optional; fall back cleanly to main channel */ }
    }
    if (lite || main) return { primary: lite || main, main, lite };
    throw mainErr || Object.assign(Error("电脑尚未发布更新。"), { code: "ENOENT" });
  }
  async function snapshot() {
    return (await resolveSnapshots()).primary;
  }

  /**
   * Re-verify the currently published release under `exoHome` and broadcast an
   * `update_available` notification to all registered listeners (e.g. online paired phones).
   */
  async function publish(opts = {}) {
    let snap;
    try {
      snap = await snapshot();
    } catch (e) {
      return e?.code === "ENOENT" ? error(404, "电脑尚未发布更新。") : error(409, "无法核实已发布版本，请重新发布。");
    }
    const notesOverride = typeof opts?.notes === "string" && opts.notes.trim() ? opts.notes.trim().slice(0, 1200) : "";
    const payload = buildUpdateAvailablePayload(
      notesOverride ? { ...snap.release, notes: notesOverride } : snap.release,
      { publishedAt: snap.publishedAt },
    );
    const listenerResults = [];
    for (const fn of publishListeners) {
      try {
        const r = await fn(payload, snap);
        listenerResults.push({ ok: true, result: r });
      } catch (err) {
        listenerResults.push({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      ok: true,
      update: payload,
      release: snap.release,
      notifiedListeners: listenerResults.length,
    };
  }

  function onUpdatePublished(fn) {
    if (typeof fn !== "function") return () => {};
    publishListeners.add(fn);
    return () => { publishListeners.delete(fn); };
  }

  async function run(input) {
    const checking = input?.action === "check";
    const fields = checking ? ["action"] : ["action", "sha256", "offset", "length"];
    if ((!checking && input?.action !== "chunk") || Object.keys(input).some(k => !fields.includes(k)))
      return error(400, "只支持检查版本和读取更新分块。");
    const { offset, length } = input;
    if (!checking && (!validHash(input.sha256) || !integer(offset) || offset < 0 ||
        !integer(length) || length <= 0 || length > 262144 || !integer(offset + length)))
      return error(400, "请核对下载位置和长度。");
    try {
      const { primary, main, lite } = await resolveSnapshots();
      if (checking) return { ok: true, ...primary.release };
      const chosen = [lite, main].find(c => c && c.release.sha256 === input.sha256);
      if (!chosen) return error(409, "已发布新版本，请重新检查。");
      const { release, file, stat } = chosen;
      if (offset >= release.size || offset + length > release.size) return error(416, "下载范围超过文件末尾。");
      const handle = await open(file, "r");
      try {
        requireValid(stamp(await handle.stat()) === stamp(stat));
        const bytes = Buffer.alloc(length);
        let filled = 0;
        while (filled < length) {
          const r = await handle.read(bytes, filled, length - filled, offset + filled);
          requireValid(r.bytesRead > 0);
          filled += r.bytesRead;
        }
        requireValid(stamp(await handle.stat()) === stamp(stat));
        return { ok: true, sha256: release.sha256, offset, dataB64: bytes.toString("base64") };
      } finally { await handle.close(); }
    } catch (e) {
      return e?.code === "ENOENT" ? error(404, "电脑尚未发布更新。") : error(409, "无法核实已发布版本，请重新检查。");
    }
  }
  return {
    run,
    snapshot,
    publish,
    register: publish,
    onUpdatePublished,
    pushViaAdb: (adbOpts = {}) => pushVerifiedUpdateViaAdb({ exoHome, preferLite, ...adbOpts }),
  };
}
