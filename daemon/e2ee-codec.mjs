/**
 * Shared crypto (`exo-e2ee-v1`), `exo://pair` codec, network endpoint discovery,
 * and Windows sleep-guard helper for `daemon/remote-tunnel.mjs`.
 * Pure Node ESM, zero external dependencies, <= 200 LOC.
 */
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces as osNetworkInterfaces } from "node:os";
import { join, delimiter } from "node:path";
import { atomicWriteJson } from "../core/shared-fs.mjs";
import { headerValue } from "../core/shared-http.mjs";
export { atomicWriteJson, headerValue };

const VIRTUAL_NIC_RE = /vethernet|wsl|hyper-v|docker|vbox|vmware|virtual|loopback|tun|tap|wintun|zerotier|tailscale|wireguard|clash|mihomo|sing-box|meta|radmin|hamachi|vpn|nekobox|v2ray|shadowsocks|openvpn|nordlynx|proton/i;
const PROXY_ENV_KEYS = new Set(["http_proxy", "https_proxy", "all_proxy"]);

/**
 * Strip inherited HTTP/HTTPS/ALL proxy variables (case-insensitively) for outbound tunnel
 * subprocesses (`ssh`, `frpc`, `cloudflared`), while preserving `NO_PROXY` and all other env vars.
 */
export function buildCleanTunnelEnv(baseEnv = process.env, extra = null) {
  const out = {};
  if (baseEnv && typeof baseEnv === "object") {
    for (const [k, v] of Object.entries(baseEnv)) {
      if (v === undefined) continue;
      if (PROXY_ENV_KEYS.has(k.toLowerCase())) continue;
      out[k] = v;
    }
  }
  if (extra && typeof extra === "object") {
    for (const [k, v] of Object.entries(extra)) {
      if (v === undefined) continue;
      if (PROXY_ENV_KEYS.has(k.toLowerCase())) continue;
      out[k] = v;
    }
  }
  return out;
}

export const computeKeyId = (keyBuf) => createHash("sha256").update(keyBuf).digest("hex").slice(0, 8);

export function encryptE2eeEnvelope({ keyBuf, keyId, plaintextObj, ts = Date.now(), nonce, isResponse = false, ivBuf }) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) throw new Error("E2EE key must be 32 bytes");
  const cleanNonce = String(nonce || "").trim();
  if (!cleanNonce) throw new Error("nonce is required");
  const iv = ivBuf ? Buffer.from(ivBuf) : randomBytes(12);
  if (iv.length !== 12) throw new Error("GCM IV must be 12 bytes");
  const aad = Buffer.from(`${isResponse ? "exo-e2ee-v1-resp" : "exo-e2ee-v1"}:${keyId}:${ts}:${cleanNonce}`, "utf8");
  const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(plaintextObj), "utf8")), cipher.final(), cipher.getAuthTag()]);
  return { v: 1, iv: iv.toString("base64"), ct: ct.toString("base64"), ts, nonce: cleanNonce };
}

export function decryptE2eeEnvelope({ keyBuf, keyId, envelope, isResponse = false }) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || envelope.v !== 1) throw new Error("加密信封格式或版本无效");
  const ts = envelope.ts;
  const nonce = typeof envelope.nonce === "string" ? envelope.nonce.trim() : "";
  if (typeof ts !== "number" || !Number.isFinite(ts) || !nonce) throw new Error("缺少有效的时间戳或 nonce");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const ctAll = Buffer.from(String(envelope.ct || ""), "base64");
  if (iv.length !== 12 || ctAll.length < 16) throw new Error("加密参数长度无效");
  const aad = Buffer.from(`${isResponse ? "exo-e2ee-v1-resp" : "exo-e2ee-v1"}:${keyId}:${ts}:${nonce}`, "utf8");
  const decipher = createDecipheriv("aes-256-gcm", keyBuf, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(ctAll.subarray(ctAll.length - 16));
  const parsed = JSON.parse(Buffer.concat([decipher.update(ctAll.subarray(0, ctAll.length - 16)), decipher.final()]).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("解密明文不是有效 JSON 对象");
  return parsed;
}

export const encodePairUri = (payload) => `exo://pair?v=1&d=${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;

export function decodePairUri(uri) {
  const parsed = new URL(String(uri || "").trim());
  if (parsed.protocol !== "exo:" || parsed.hostname !== "pair") throw new Error("不是有效的 exo://pair 配对链接");
  const d = parsed.searchParams.get("d") || "";
  if (!d) throw new Error("配对链接缺少数据段");
  return JSON.parse(Buffer.from(d, "base64url").toString("utf8"));
}

export const cleanIp = (raw) => String(raw || "").trim().replace(/%\S+$/, "").replace(/^::ffff:/i, "").toLowerCase();
export const isLoopbackAddr = (raw) => { const c = cleanIp(raw); return c === "127.0.0.1" || c === "::1"; };
export const isGlobalUnicastIpv6 = (addr) => { const c = cleanIp(addr); return Boolean(c && c.includes(":") && c !== "::1" && /^[23][0-9a-f]{0,3}:/i.test(c)); };

export function parseIpv4Parts(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(cleanIp(ip));
  if (!m) return null;
  const nums = m.slice(1).map(Number);
  return nums.some((n) => n < 0 || n > 255) ? null : nums;
}
const ipv4ToInt = (p) => (((p[0] << 24) >>> 0) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
export const isTailscaleIpv4 = (ip) => { const p = parseIpv4Parts(ip); return Boolean(p && p[0] === 100 && p[1] >= 64 && p[1] <= 127); };
export const isPrivateLanIpv4 = (ip) => { const p = parseIpv4Parts(ip); return Boolean(p && !(p[0] === 198 && (p[1] === 18 || p[1] === 19)) && ((p[0] === 192 && p[1] === 168) || p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31))); };
export const isPrivateOrLoopback = (raw) => {
  const c = cleanIp(raw);
  if (c === "127.0.0.1" || c === "::1" || c.startsWith("fe80:") || c.startsWith("fc") || c.startsWith("fd")) return true;
  const p = parseIpv4Parts(c);
  return Boolean(p && (p[0] === 127 || isPrivateLanIpv4(c) || isTailscaleIpv4(c) || (p[0] === 169 && p[1] === 254)));
};

export function resolveOrCreateTunnelState(statePath, hostName) {
  if (statePath && existsSync(statePath)) {
    try {
      const d = JSON.parse(readFileSync(statePath, "utf8"));
      const buf = Buffer.from(String(d?.e2eeKey || ""), "base64");
      if (buf.length === 32) {
        const keyId = computeKeyId(buf);
        const hostId = typeof d.hostId === "string" && d.hostId.trim() ? d.hostId.trim() : `pc-${createHash("sha256").update(`${hostName}-${keyId}`).digest("hex").slice(0, 8)}`;
        return { keyBuf: buf, e2eeKey: buf.toString("base64"), keyId, hostId, customRemoteUrl: typeof d.customRemoteUrl === "string" ? d.customRemoteUrl.trim() : "" };
      }
    } catch {}
  }
  const keyBuf = randomBytes(32);
  const e2eeKey = keyBuf.toString("base64");
  const keyId = computeKeyId(keyBuf);
  const hostId = `pc-${createHash("sha256").update(`${hostName}-${keyId}`).digest("hex").slice(0, 8)}`;
  if (statePath) atomicWriteJson(statePath, { version: 1, hostId, e2eeKey, keyId, customRemoteUrl: "", updatedAt: new Date().toISOString() });
  return { keyBuf, e2eeKey, keyId, hostId, customRemoteUrl: "" };
}

export function findCloudflaredBinary(env = process.env) {
  const dirs = String(env.PATH || env.Path || "").split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const d of dirs) for (const ext of exts) { const p = join(d, `cloudflared${ext}`); if (existsSync(p)) return p; }
  if (process.platform === "win32") {
    const fixed = [
      "C:\\Program Files\\cloudflared\\cloudflared.exe",
      "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "cloudflared.exe")] : []),
      ...(env.USERPROFILE ? [join(env.USERPROFILE, "scoop", "shims", "cloudflared.exe")] : []),
    ];
    for (const p of fixed) if (existsSync(p)) return p;
  }
  return "";
}

let cachedOsInterfaces = { at: 0, value: null };
const OS_INTERFACES_TTL_MS = 10_000;

function readInterfacesCached(netIfFn) {
  const inTest = Boolean(
    process.env?.VITEST
    || String(process.env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || process.env?.NODE_TEST_CONTEXT,
  );
  if (!inTest && netIfFn === osNetworkInterfaces) {
    const now = Date.now();
    if (cachedOsInterfaces.value && now - cachedOsInterfaces.at < OS_INTERFACES_TTL_MS) {
      return cachedOsInterfaces.value;
    }
    const value = osNetworkInterfaces() || {};
    cachedOsInterfaces = { at: Date.now(), value };
    return value;
  }
  return netIfFn() || {};
}

export function scanInterfaceEndpoints(netIfFn, lanPort, candidateUrls = []) {
  const lanRanked = [], tailscaleUrls = [], ipv6Urls = [];
  const validPort = typeof lanPort === "number" && Number.isInteger(lanPort) && lanPort > 0 ? lanPort : 0;
  try {
    if (validPort > 0) {
      for (const [name, entries] of Object.entries(readInterfacesCached(netIfFn))) {
        if (!Array.isArray(entries)) continue;
        const isVirt = VIRTUAL_NIC_RE.test(name), isWifi = /wi-?fi|wlan|wireless|无线/i.test(name), isEth = /ethernet|eth|en\d|以太网/i.test(name);
        for (const item of entries) {
          if (!item || item.internal || !item.address) continue;
          const fam = String(item.family);
          if (fam === "IPv4" || fam === "4") {
            if (isTailscaleIpv4(item.address)) tailscaleUrls.push(`http://${item.address}:${validPort}`);
            else if (isPrivateLanIpv4(item.address)) {
              const score = (isVirt ? -100 : 100) + (isWifi ? 40 : isEth ? 25 : 0) + (item.address.startsWith("192.168.") ? 10 : 0);
              lanRanked.push({ score, url: `http://${item.address}:${validPort}` });
            }
          } else if ((fam === "IPv6" || fam === "6") && isGlobalUnicastIpv6(item.address)) {
            ipv6Urls.push(`http://[${item.address.replace(/%\S+$/, "")}]:${validPort}`);
          }
        }
      }
    }
  } catch {}
  lanRanked.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  const mcOrigins = Array.isArray(candidateUrls) ? candidateUrls.map((u) => { try { return new URL(u).origin; } catch { return ""; } }).filter(Boolean) : [];
  return { lanUrls: [...new Set([...mcOrigins, ...lanRanked.map((x) => x.url)])], tailscaleUrls: [...new Set(tailscaleUrls)], ipv6Urls: [...new Set(ipv6Urls)] };
}

export function matchInterfaceIpForPeer(peerIp, netIfFn) {
  const peerParts = parseIpv4Parts(peerIp);
  if (!peerParts) return "";
  const peerInt = ipv4ToInt(peerParts);
  let subnetHit = "", slash24Hit = "";
  try {
    for (const entries of Object.values(netIfFn() || {})) {
      if (!Array.isArray(entries)) continue;
      for (const item of entries) {
        if (!item || item.internal || (item.family !== "IPv4" && item.family !== 4)) continue;
        const lp = parseIpv4Parts(item.address);
        if (!lp) continue;
        const mp = parseIpv4Parts(item.netmask);
        if (mp && ((ipv4ToInt(lp) & ipv4ToInt(mp)) >>> 0) === ((peerInt & ipv4ToInt(mp)) >>> 0)) { subnetHit = item.address; break; }
        if (!slash24Hit && lp[0] === peerParts[0] && lp[1] === peerParts[1] && lp[2] === peerParts[2]) slash24Hit = item.address;
      }
      if (subnetHit) break;
    }
  } catch {}
  return subnetHit || slash24Hit;
}

export function createSleepGuard({ idleReleaseMs, driver }) {
  let active = false, child = null, idleTimer = null;
  const stop = () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (!active && !child) return;
    active = false;
    if (driver) { try { driver.stop?.(); } catch {} return; }
    if (child) { const proc = child; child = null; try { proc.stdin?.end?.(); } catch {} try { proc.kill(); } catch {} }
  };
  const start = () => {
    if (active) return;
    active = true;
    if (driver) { try { driver.start?.(); } catch {} return; }
    if (process.platform !== "win32") return;
    const ps = "$s='[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);';"
      + "$t=Add-Type -MemberDefinition $s -Name ExoSleep -Namespace Win32 -PassThru;"
      + "[void]$t::SetThreadExecutionState(0x80000001);try{[Console]::In.ReadLine()|Out-Null}finally{[void]$t::SetThreadExecutionState(0x80000000)}";
    try {
      const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      child = proc;
      proc.unref?.();
      proc.once("exit", () => { if (child === proc) { child = null; active = false; } });
      proc.once("error", () => { if (child === proc) { child = null; active = false; } });
    } catch { child = null; active = false; }
  };
  return {
    touch() { start(); if (idleTimer) clearTimeout(idleTimer); idleTimer = setTimeout(stop, idleReleaseMs); idleTimer.unref?.(); },
    status: () => ({ active, idleReleaseMs }),
    dispose: stop,
  };
}
