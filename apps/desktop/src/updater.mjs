/**
 * In-app update checker with SHA-256 checksum verification against GitHub Releases.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const DEFAULT_REPO = "WeiQiLuo-HIAS/dsh-exoskeleton";
const DEFAULT_TIMEOUT_MS = 8000;

export function parseSemver(raw) {
  const clean = String(raw || "").trim().replace(/^v/i, "");
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || "",
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  return pa.prerelease.localeCompare(pb.prerelease);
}

/**
 * Parse standard sha256sum output (`<64-hex>  <filename>` or `<64-hex> *<filename>`).
 */
export function parseSha256Sums(text) {
  const map = new Map();
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([0-9a-fA-F]{64})\s+[* ]?(.+)$/);
    if (!m) continue;
    const hash = m[1].toLowerCase();
    const name = m[2].trim().replace(/^\.\/+/, "");
    if (name) map.set(name, hash);
  }
  return map;
}

export function verifyFileSha256(filePath, expectedHex) {
  const expected = String(expectedHex || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    return { ok: false, expected, actual: "", reason: "校验码格式无效" };
  }
  const actual = createHash("sha256").update(readFileSync(filePath)).digest("hex").toLowerCase();
  return {
    ok: actual === expected,
    expected,
    actual,
    reason: actual === expected ? "" : "文件校验不一致，已取消安装",
  };
}

async function fetchWithTimeout(url, fetchFn, timeoutMs, accept = "application/vnd.github+json") {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await fetchFn(url, {
      method: "GET",
      signal: ctrl.signal,
      headers: {
        accept,
        "user-agent": "exoskeleton-desktop/0.7.0",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForDesktopUpdate({
  currentVersion = "0.7.0",
  repo = DEFAULT_REPO,
  fetchFn = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const releaseApi = `https://api.github.com/repos/${repo}/releases/latest`;
  try {
    const res = await fetchWithTimeout(releaseApi, fetchFn, timeoutMs);
    if (!res?.ok) {
      return {
        ok: false,
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        message: res?.status === 404 ? "暂未找到可下载的正式版本。" : `检查更新失败（状态码 ${res?.status || 0}）。`,
      };
    }

    const release = await res.json();
    const latestVersion = String(release?.tag_name || release?.name || "").trim().replace(/^v/i, "");
    const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
    const assets = Array.isArray(release?.assets) ? release.assets : [];

    const setupAsset =
      assets.find((a) => /^Exoskeleton-Setup-.*\.exe$/i.test(String(a?.name || ""))) ||
      assets.find((a) => /\.exe$/i.test(String(a?.name || ""))) ||
      assets.find((a) => /^Exoskeleton-Portable-.*\.zip$/i.test(String(a?.name || ""))) ||
      null;
    const sumsAsset = assets.find((a) => /^SHA256SUMS(\.txt)?$/i.test(String(a?.name || ""))) || null;

    let sha256 = "";
    let checksumListed = false;
    let checksumError = "";

    if (hasUpdate && sumsAsset?.browser_download_url) {
      try {
        const sumRes = await fetchWithTimeout(sumsAsset.browser_download_url, fetchFn, timeoutMs, "text/plain");
        if (sumRes?.ok) {
          const sumMap = parseSha256Sums(await sumRes.text());
          if (setupAsset?.name && sumMap.has(setupAsset.name)) {
            sha256 = sumMap.get(setupAsset.name);
            checksumListed = true;
          } else {
            checksumError = "未在校验清单中找到对应安装包的校验码。";
          }
        } else {
          checksumError = `未能读取校验清单（状态码 ${sumRes?.status || 0}）。`;
        }
      } catch {
        checksumError = "读取校验清单超时，请稍后重试。";
      }
    }

    return {
      ok: true,
      hasUpdate,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      releaseUrl: String(release?.html_url || `https://github.com/${repo}/releases/latest`),
      publishedAt: String(release?.published_at || ""),
      releaseNotes: String(release?.body || "").slice(0, 1200),
      asset: setupAsset
        ? {
            name: String(setupAsset.name || ""),
            size: Number(setupAsset.size || 0),
            downloadUrl: String(setupAsset.browser_download_url || ""),
          }
        : null,
      checksumUrl: sumsAsset ? String(sumsAsset.browser_download_url || "") : "",
      sha256,
      checksumListed,
      checksumError,
      message: hasUpdate
        ? (checksumListed
            ? `发现新版本 ${latestVersion}，已获取官方校验码。`
            : `发现新版本 ${latestVersion}，建议前往发布页核对后下载。`)
        : `当前已是最新版本（${currentVersion}）。`,
    };
  } catch (err) {
    const isAbort = err && typeof err === "object" && (err.name === "AbortError" || /abort/i.test(String(err.message || "")));
    return {
      ok: false,
      hasUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
      message: isAbort ? "检查更新超时，请稍后再试。" : "当前无法连接更新服务，请检查网络后重试。",
    };
  }
}
