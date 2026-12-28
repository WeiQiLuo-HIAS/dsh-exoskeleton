/**
 * Open-Source Pluggable Public Transport Adapter Registry (`daemon/relay-transport-adapter.mjs`).
 *
 * Zero cloud vendor / tunnel tool lock-in: core only depends on the thin `RelayTransportAdapter`
 * contract (`detect`, `start`, `stop`, `status`, optional `deploy`).
 *
 * Built-in peer drivers (all equal peers, no vendor hardcoding):
 *   1. `unified-relay`    — Default single-port dual-channel encrypted relay (`unified-relay-client.mjs`)
 *   2. `ssh-reverse`      — Generic OpenSSH reverse tunnel (compatible with existing SSH VPS setups)
 *   3. `frp`              — Generic frp client (compatible with existing frps/frpc setups)
 *   4. `cloudflared`      — Zero-VPS quick/named tunnel via cloudflared
 *   5. `direct-lan-ipv6`  — Zero-relay direct LAN / Tailscale / global IPv6 endpoints
 *
 * Community plugin slot:
 *   Drop any `<exoHome>/transports/<id>.json` manifest declaring
 *   `{ id, label, description?, healthUrl?, publicBaseUrl?, command?, args? }`
 *   to plug in a new transport without editing a single line of core code.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { buildCleanTunnelEnv, findCloudflaredBinary, scanInterfaceEndpoints } from "./e2ee-codec.mjs";
import { findFrpcBinary, resolveSshBin } from "./frp-tunnel.mjs";
import { createUnifiedRelayClient } from "./unified-relay-client.mjs";

export const RELAY_TRANSPORT_PROTOCOL = "exo-relay-transport-v1";

const SAFE_DRIVER_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const CF_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function drainChildPipes(child, onStderr) {
  if (!child) return;
  try { child.stdout?.on?.("data", () => {}); } catch {}
  try {
    child.stderr?.on?.("data", (chunk) => {
      if (typeof onStderr === "function") onStderr(String(chunk));
    });
  } catch {}
}

function normalizeHttpUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

async function probeHealthUrl(url, { fetchFn = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const safe = normalizeHttpUrl(url);
  if (!safe) return { ok: false, latencyMs: 0, error: "健康探针地址无效" };
  const started = Date.now();
  try {
    const res = await fetchFn(safe, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(Math.max(300, Math.min(15_000, timeoutMs))),
    });
    const latencyMs = Date.now() - started;
    let data = {};
    try { data = await res.json(); } catch {}
    return {
      ok: res.ok && data?.ok !== false,
      status: res.status,
      latencyMs,
      data,
      error: res.ok ? "" : `探活返回 HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function validateRelayTransportAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") {
    throw new TypeError("传输驱动必须是对象");
  }
  const id = String(adapter.id || "").trim();
  if (!SAFE_DRIVER_ID_RE.test(id)) {
    throw new TypeError(`传输驱动 id 无效：${id || "(空)"}`);
  }
  if (typeof adapter.label !== "string" || !adapter.label.trim()) {
    throw new TypeError(`传输驱动 ${id} 缺少人类可读名称 (label)`);
  }
  for (const fn of ["detect", "start", "stop", "status"]) {
    if (typeof adapter[fn] !== "function") {
      throw new TypeError(`传输驱动 ${id} 缺少必需方法 ${fn}()`);
    }
  }
  return adapter;
}

// ==================== Built-in Peer Drivers ====================

export function createUnifiedRelayTransport(deps = {}) {
  const fetchFn = deps.fetchFn || globalThis.fetch;
  const WebSocketImpl = deps.WebSocketImpl || globalThis.WebSocket;
  let client = null;
  let lastLatencyMs = 0;
  let lastError = "";
  let healthUrl = "";

  return {
    id: "unified-relay",
    label: "单端口统一云节点（推荐）",
    description: "电脑出站长连任意自建单端口云节点，同时支持手机 5G 加密访问与多人协作群，免 frpc / 免 SSH 端口占用。",
    priority: 10,
    builtin: true,
    source: "builtin",
    async detect(ctx = {}) {
      if (typeof WebSocketImpl !== "function") {
        return { available: false, detail: "当前运行环境缺少原生 WebSocket 支持（需 Node 24+）" };
      }
      const relayBase = normalizeHttpUrl(ctx.relayUrl || "");
      if (!relayBase) {
        return {
          available: true,
          detail: "客户端驱动已就绪，填入自建单端口统一云节点地址即可一键连通",
        };
      }
      const probe = await probeHealthUrl(`${relayBase}/health`, { fetchFn, timeoutMs: ctx.timeoutMs || 3500 });
      lastLatencyMs = probe.latencyMs;
      const supportsTunnel = Array.isArray(probe.data?.capabilities)
        && probe.data.capabilities.includes("host_e2ee_tunnel");
      if (!probe.ok) {
        return { available: false, detail: `云节点暂不可达：${probe.error}`, meta: { latencyMs: probe.latencyMs } };
      }
      return {
        available: true,
        detail: supportsTunnel
          ? `统一云节点在线（延迟 ${probe.latencyMs}ms，支持双信道）`
          : `云节点可达（延迟 ${probe.latencyMs}ms）`,
        meta: { latencyMs: probe.latencyMs, capabilities: probe.data?.capabilities || [] },
      };
    },
    async start(config = {}) {
      await this.stop();
      const relayBase = normalizeHttpUrl(config.relayUrl);
      if (!relayBase) throw new Error("unified-relay 启动需要合法的 relayUrl");
      healthUrl = `${relayBase}/health`;
      lastError = "";

      const started = Date.now();
      client = createUnifiedRelayClient({
        relayUrl: relayBase,
        hostId: config.hostId,
        hostToken: config.hostToken,
        localPort: config.localPort,
        localBaseUrl: config.localBaseUrl,
        reconnectDelaysMs: config.reconnectDelaysMs,
        pingIntervalMs: config.pingIntervalMs,
        pongTimeoutMs: config.pongTimeoutMs,
        requestTimeoutMs: config.requestTimeoutMs,
        maxBulkConcurrency: config.maxBulkConcurrency,
        WebSocketImpl,
        onStatus: config.onStatus,
        onRequest: config.onRequest,
      });
      client.start();
      if (config.backgroundReconnect === true) {
        try {
          await client.waitUntilConnected(Number(config.connectTimeoutMs) || 3500);
          lastLatencyMs = Date.now() - started;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          const curSt = client.status();
          if (!curSt.running) {
            await client.stop().catch(() => {});
            client = null;
            throw err;
          }
        }
        return {
          publicBaseUrl: client.publicBaseUrl,
          healthUrl,
          mode: "unified-relay",
          detail: client.status().connected
            ? `已连通单端口统一云节点（握手耗时 ${lastLatencyMs}ms）`
            : `单端口统一云节点已在后台重连中（${lastError || "等待远端可达"}）`,
        };
      }
      try {
        await client.waitUntilConnected(Number(config.connectTimeoutMs) || 8000);
        lastLatencyMs = Date.now() - started;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        await client.stop().catch(() => {});
        client = null;
        throw err;
      }
      return {
        publicBaseUrl: client.publicBaseUrl,
        healthUrl,
        mode: "unified-relay",
        detail: `已连通单端口统一云节点（握手耗时 ${lastLatencyMs}ms）`,
      };
    },
    async stop() {
      const cur = client;
      client = null;
      if (cur) await cur.stop();
    },
    async status() {
      const st = client ? client.status() : null;
      return {
        running: Boolean(st?.running && st?.connected),
        connected: Boolean(st?.connected),
        publicBaseUrl: st?.publicBaseUrl || "",
        healthUrl,
        latencyMs: lastLatencyMs,
        error: st?.lastError || lastError,
        mode: "unified-relay",
        ...(st ? { hostId: st.hostId, requestsHandled: st.requestsHandled } : {}),
      };
    },
  };
}

export function createSshReverseTransport(deps = {}) {
  const spawnFn = deps.spawnFn || spawn;
  const resolveSshFn = deps.resolveSshFn || resolveSshBin;
  let proc = null;
  let externalPid = 0;
  let externalMode = false;
  let publicBaseUrl = "";
  let healthUrl = "";
  let lastError = "";

  return {
    id: "ssh-reverse",
    label: "SSH 反向隧道（兼容旧配置）",
    description: "使用系统自带 OpenSSH 建立反向端口映射，兼容已有云主机免 frpc 部署方案。",
    priority: 20,
    builtin: true,
    source: "builtin",
    async detect(ctx = {}) {
      const bin = resolveSshFn();
      const exists = bin === "ssh" ? true : existsSync(bin);
      const keeperPath = ctx.exoHome ? join(ctx.exoHome, "bin", "start-aliyun-relay.mjs") : "";
      const hasKeeper = Boolean(keeperPath && existsSync(keeperPath));
      return {
        available: exists,
        detail: exists
          ? (hasKeeper ? `检测到 OpenSSH 与已部署反向隧道保活脚本（${bin}）` : `检测到系统 OpenSSH 客户端（${bin}）`)
          : "未检测到系统 OpenSSH 客户端",
        meta: { bin, hasKeeper },
      };
    },
    async start(config = {}) {
      await this.stop();
      lastError = "";
      publicBaseUrl = normalizeHttpUrl(config.publicBaseUrl || "");
      healthUrl = normalizeHttpUrl(config.healthUrl || (publicBaseUrl ? `${publicBaseUrl}/api/exoskeleton/v1/e2ee/ping` : ""));
      if (config.keeperScriptPath && existsSync(config.keeperScriptPath)) {
        const child = spawnFn(process.execPath, [config.keeperScriptPath], {
          stdio: "ignore",
          windowsHide: true,
          env: buildCleanTunnelEnv(process.env, config.env || {}),
        });
        proc = child;
        child.once("error", (e) => { if (proc === child) { lastError = e.message; proc = null; publicBaseUrl = ""; healthUrl = ""; } });
        child.once("exit", () => { if (proc === child) { proc = null; publicBaseUrl = ""; healthUrl = ""; } });
      } else if (publicBaseUrl) {
        externalMode = true;
        const pidNum = Number(config.externalPid || 0);
        externalPid = Number.isInteger(pidNum) && pidNum > 0 ? pidNum : 0;
      } else {
        throw new Error("ssh-reverse 启动需要提供 keeperScriptPath 或已运行的 publicBaseUrl");
      }
      return { publicBaseUrl, healthUrl, mode: "ssh-reverse" };
    },
    async stop() {
      const p = proc;
      const extPid = externalPid;
      proc = null;
      externalPid = 0;
      externalMode = false;
      publicBaseUrl = "";
      healthUrl = "";
      if (p) { try { p.kill(); } catch {} }
      if (extPid > 0 && extPid !== process.pid) {
        try { process.kill(extPid); } catch {}
      }
    },
    async status() {
      let extAlive = externalMode && Boolean(publicBaseUrl);
      if (extAlive && externalPid > 0) {
        try { process.kill(externalPid, 0); } catch { extAlive = false; externalMode = false; externalPid = 0; publicBaseUrl = ""; healthUrl = ""; }
      }
      return {
        running: Boolean(proc || extAlive),
        ...(externalPid > 0 ? { externalPid } : {}),
        publicBaseUrl,
        healthUrl,
        error: lastError,
        mode: "ssh-reverse",
      };
    },
  };
}

export function createFrpTransport(deps = {}) {
  const findFrpcFn = deps.findFrpcFn || findFrpcBinary;
  const spawnFn = deps.spawnFn || spawn;
  let proc = null;
  let publicBaseUrl = "";
  let healthUrl = "";
  let lastError = "";

  return {
    id: "frp",
    label: "FRP 客户端隧道（兼容旧配置）",
    description: "通过标准 frpc 反向代理映射本机加密端口，兼容已有 frps 服务器。",
    priority: 30,
    builtin: true,
    source: "builtin",
    async detect() {
      const bin = findFrpcFn();
      return {
        available: Boolean(bin),
        detail: bin ? `检测到 frpc：${bin}` : "未检测到 frpc 客户端（如无需兼容旧 frp 服务，建议直接使用单端口统一云节点）",
        meta: { binPath: bin },
      };
    },
    async start(config = {}) {
      await this.stop();
      lastError = "";
      const bin = config.frpcBinPath || findFrpcFn();
      if (!bin || !existsSync(bin)) throw new Error("未检测到 frpc 可执行文件");
      if (!config.configPath || !existsSync(config.configPath)) {
        throw new Error("启动 frp 需要提供有效的 frpc 配置文件路径 (configPath)");
      }
      publicBaseUrl = normalizeHttpUrl(config.publicBaseUrl || "");
      healthUrl = normalizeHttpUrl(config.healthUrl || (publicBaseUrl ? `${publicBaseUrl}/api/exoskeleton/v1/e2ee/ping` : ""));
      const child = spawnFn(bin, ["-c", config.configPath], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: buildCleanTunnelEnv(process.env),
      });
      proc = child;
      drainChildPipes(child);
      child.once("error", (e) => { if (proc === child) { lastError = e.message; proc = null; publicBaseUrl = ""; healthUrl = ""; } });
      child.once("exit", () => { if (proc === child) { proc = null; publicBaseUrl = ""; healthUrl = ""; } });
      return { publicBaseUrl, healthUrl, mode: "frp" };
    },
    async stop() {
      const p = proc;
      proc = null;
      publicBaseUrl = "";
      healthUrl = "";
      if (p) { try { p.kill(); } catch {} }
    },
    async status() {
      return {
        running: Boolean(proc),
        publicBaseUrl,
        healthUrl,
        error: lastError,
        mode: "frp",
      };
    },
  };
}

export function createCloudflaredTransport(deps = {}) {
  const findCfFn = deps.findCloudflaredFn || findCloudflaredBinary;
  const spawnFn = deps.spawnFn || spawn;
  let proc = null;
  let publicBaseUrl = "";
  let healthUrl = "";
  let lastError = "";

  return {
    id: "cloudflared",
    label: "Cloudflared 免服务器免费隧道",
    description: "无需购买云服务器，由本机 cloudflared 临时或固定分配 HTTPS 公网加密入口。",
    priority: 40,
    builtin: true,
    source: "builtin",
    async detect() {
      const bin = findCfFn();
      return {
        available: Boolean(bin),
        detail: bin ? `检测到 cloudflared：${bin}` : "未安装 cloudflared（可选：winget install Cloudflare.cloudflared）",
        meta: { binPath: bin },
      };
    },
    async start(config = {}) {
      await this.stop();
      lastError = "";
      const bin = config.binPath || findCfFn();
      if (!bin) throw new Error("未检测到 cloudflared 可执行文件");
      const localPort = Number(config.localPort);
      if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
        throw new Error("cloudflared 启动需要有效的 localPort");
      }
      const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 15_000;

      return await new Promise((resolveStart, rejectStart) => {
        let settled = false;
        const finish = (err, val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (err) rejectStart(err);
          else resolveStart(val);
        };
        const child = spawnFn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${localPort}`], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          env: buildCleanTunnelEnv(process.env),
        });
        proc = child;
        const onChunk = (chunk) => {
          const m = CF_URL_RE.exec(String(chunk));
          if (m) {
            publicBaseUrl = m[0];
            healthUrl = `${publicBaseUrl}/api/exoskeleton/v1/e2ee/ping`;
            finish(null, { publicBaseUrl, healthUrl, mode: "cloudflared" });
          }
        };
        child.stdout?.on("data", onChunk);
        child.stderr?.on("data", onChunk);
        child.once("error", (err) => {
          if (proc === child) { lastError = err.message; proc = null; publicBaseUrl = ""; healthUrl = ""; }
          finish(err);
        });
        child.once("exit", (code) => {
          if (proc === child) { proc = null; publicBaseUrl = ""; healthUrl = ""; }
          if (!settled) {
            lastError = `cloudflared 提前退出（退出码 ${code ?? -1}）`;
            finish(new Error(lastError));
          }
        });
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          proc = null;
          lastError = "等待 cloudflared 分配公网地址超时";
          finish(new Error(lastError));
        }, timeoutMs);
        timer.unref?.();
      });
    },
    async stop() {
      const p = proc;
      proc = null;
      publicBaseUrl = "";
      healthUrl = "";
      if (p) { try { p.kill(); } catch {} }
    },
    async status() {
      return {
        running: Boolean(proc && publicBaseUrl),
        publicBaseUrl,
        healthUrl,
        error: lastError,
        mode: "cloudflared",
      };
    },
  };
}

export function createDirectLanIpv6Transport(deps = {}) {
  const netIfFn = deps.networkInterfacesFn || networkInterfaces;
  let active = false;
  let publicBaseUrl = "";
  let healthUrl = "";
  let endpoints = { lanUrls: [], tailscaleUrls: [], ipv6Urls: [] };

  function pickPreferred(ep) {
    return ep.tailscaleUrls[0] || ep.ipv6Urls[0] || ep.lanUrls[0] || "";
  }

  return {
    id: "direct-lan-ipv6",
    label: "局域网 / Tailscale / IPv6 直连（零中转）",
    description: "同一 Wi-Fi、热点、虚拟组网或公网 IPv6 环境下直连本机，零中转延迟最低。",
    priority: 50,
    builtin: true,
    source: "builtin",
    async detect(ctx = {}) {
      const localPort = Number(ctx.localPort || 18956);
      const scanned = scanInterfaceEndpoints(netIfFn, localPort);
      const all = [...scanned.tailscaleUrls, ...scanned.ipv6Urls, ...scanned.lanUrls];
      return {
        available: all.length > 0,
        detail: all.length > 0
          ? `发现 ${all.length} 个直连入口（优先：${pickPreferred(scanned)}）`
          : "未发现可用局域网、组网或 IPv6 地址",
        meta: scanned,
      };
    },
    async start(config = {}) {
      const localPort = Number(config.localPort || 18956);
      endpoints = scanInterfaceEndpoints(netIfFn, localPort);
      const chosen = normalizeHttpUrl(config.preferredUrl || "") || pickPreferred(endpoints);
      if (!chosen) throw new Error("未找到可用的局域网 / Tailscale / IPv6 直连地址");
      active = true;
      publicBaseUrl = chosen;
      healthUrl = `${chosen}/health`;
      return { publicBaseUrl, healthUrl, mode: "direct-lan-ipv6" };
    },
    async stop() {
      active = false;
      publicBaseUrl = "";
      healthUrl = "";
    },
    async status() {
      return {
        running: active,
        publicBaseUrl,
        healthUrl,
        mode: "direct-lan-ipv6",
        endpoints,
      };
    },
  };
}

// ==================== Community Manifest Plugin Loader ====================

export function createCommunityManifestTransport(manifest, { manifestPath = "", fetchFn = globalThis.fetch, spawnFn = spawn } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("社区传输插件清单必须是 JSON 对象");
  }
  const id = String(manifest.id || "").trim();
  if (!SAFE_DRIVER_ID_RE.test(id)) throw new Error(`社区传输插件 id 无效：${id || "(空)"}`);
  const label = String(manifest.label || "").trim().slice(0, 80);
  if (!label) throw new Error(`社区传输插件 ${id} 缺少 label`);
  const description = String(manifest.description || "社区外部传输插件（通过标准接口接入，外骨骼端到端加密自动生效）").trim().slice(0, 240);
  const rawHealthUrl = manifest.healthUrl ? normalizeHttpUrl(manifest.healthUrl) : "";
  if (manifest.healthUrl && !rawHealthUrl) throw new Error(`社区传输插件 ${id} 的 healthUrl 必须是合法 http/https 地址`);
  const rawPublicUrl = manifest.publicBaseUrl ? normalizeHttpUrl(manifest.publicBaseUrl) : "";
  if (manifest.publicBaseUrl && !rawPublicUrl) throw new Error(`社区传输插件 ${id} 的 publicBaseUrl 必须是合法 http/https 地址`);

  const command = typeof manifest.command === "string" ? manifest.command.trim() : "";
  if (command && /[\0\r\n]/.test(command)) throw new Error(`社区传输插件 ${id} 的 command 包含非法字符`);
  const args = Array.isArray(manifest.args) ? manifest.args.map((a) => String(a)) : [];
  const cwd = typeof manifest.cwd === "string" && manifest.cwd.trim() ? manifest.cwd.trim() : undefined;
  const customEnv = manifest.env && typeof manifest.env === "object" && !Array.isArray(manifest.env) ? manifest.env : {};
  const priority = Number.isFinite(Number(manifest.priority)) ? Number(manifest.priority) : 80;

  let proc = null;
  let running = false;
  let activePublicUrl = rawPublicUrl;
  let activeHealthUrl = rawHealthUrl;
  let lastLatencyMs = 0;
  let lastError = "";

  return {
    id,
    label,
    description,
    priority,
    builtin: false,
    source: "community",
    manifestPath,
    async detect(ctx = {}) {
      if (rawHealthUrl) {
        const probe = await probeHealthUrl(rawHealthUrl, { fetchFn, timeoutMs: ctx.timeoutMs || 3500 });
        lastLatencyMs = probe.latencyMs;
        if (probe.ok) {
          return { available: true, detail: `社区通道在线（延迟 ${probe.latencyMs}ms）`, meta: { healthUrl: rawHealthUrl, latencyMs: probe.latencyMs } };
        }
        if (!command) {
          return { available: false, detail: `社区通道探活失败：${probe.error}`, meta: { healthUrl: rawHealthUrl } };
        }
      }
      if (command) {
        return { available: true, detail: `社区插件已声明启动命令（${command}）`, meta: { command, args } };
      }
      if (rawPublicUrl) {
        return { available: true, detail: `社区插件已声明公网入口（${rawPublicUrl}）`, meta: { publicBaseUrl: rawPublicUrl } };
      }
      return { available: false, detail: "社区插件清单未声明 command、healthUrl 或 publicBaseUrl" };
    },
    async start(config = {}) {
      await this.stop();
      lastError = "";
      activePublicUrl = normalizeHttpUrl(config.publicBaseUrl || rawPublicUrl || "");
      activeHealthUrl = normalizeHttpUrl(config.healthUrl || rawHealthUrl || "");

      if (command) {
        const mergedArgs = Array.isArray(config.args) ? config.args.map(String) : args;
        const child = spawnFn(command, mergedArgs, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          shell: false,
          ...(cwd ? { cwd } : {}),
          env: {
            ...process.env,
            ...customEnv,
            ...(config.localPort ? { EXO_LOCAL_PORT: String(config.localPort) } : {}),
            ...(config.hostId ? { EXO_HOST_ID: String(config.hostId) } : {}),
          },
        });
        proc = child;
        drainChildPipes(child);
        child.once("error", (err) => { if (proc === child) { lastError = err.message; running = false; proc = null; activePublicUrl = ""; activeHealthUrl = ""; } });
        child.once("exit", (code) => {
          if (proc !== child) return;
          if (running && code && code !== 0) lastError = `插件进程退出（退出码 ${code}）`;
          running = false;
          proc = null;
          activePublicUrl = "";
          activeHealthUrl = "";
        });
      }

      if (activeHealthUrl) {
        const probe = await probeHealthUrl(activeHealthUrl, { fetchFn, timeoutMs: Number(manifest.timeoutMs) || 4000 });
        lastLatencyMs = probe.latencyMs;
        if (!probe.ok && !command) {
          lastError = probe.error;
          throw new Error(`社区插件 ${id} 探活失败：${probe.error}`);
        }
      }

      running = true;
      return {
        publicBaseUrl: activePublicUrl || activeHealthUrl,
        healthUrl: activeHealthUrl,
        mode: `community:${id}`,
      };
    },
    async stop() {
      running = false;
      const p = proc;
      proc = null;
      activePublicUrl = "";
      activeHealthUrl = "";
      if (p) { try { p.kill(); } catch {} }
    },
    async status() {
      return {
        running: command ? Boolean(proc && running) : running,
        publicBaseUrl: activePublicUrl,
        healthUrl: activeHealthUrl,
        latencyMs: lastLatencyMs,
        error: lastError,
        mode: `community:${id}`,
      };
    },
  };
}

// ==================== RelayTransportRegistry ====================

export class RelayTransportRegistry {
  constructor(options = {}) {
    this._drivers = new Map();
    this._deps = options;
  }

  register(adapter, { override = false } = {}) {
    validateRelayTransportAdapter(adapter);
    if (!override && this._drivers.has(adapter.id)) {
      throw new Error(`传输驱动已存在：${adapter.id}`);
    }
    this._drivers.set(adapter.id, adapter);
    return adapter;
  }

  unregister(id) {
    return this._drivers.delete(String(id || "").trim());
  }

  get(id) {
    return this._drivers.get(String(id || "").trim()) || null;
  }

  list() {
    return [...this._drivers.values()]
      .sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100) || a.id.localeCompare(b.id))
      .map((d) => ({
        id: d.id,
        label: d.label,
        description: d.description || "",
        priority: Number(d.priority) || 100,
        builtin: Boolean(d.builtin),
        source: d.source || (d.builtin ? "builtin" : "custom"),
        hasDeploy: typeof d.deploy === "function",
      }));
  }

  async detectAll(ctx = {}) {
    const ordered = this.list();
    const results = await Promise.all(ordered.map(async (meta) => {
      const driver = this._drivers.get(meta.id);
      try {
        const res = await driver.detect(ctx);
        return {
          ...meta,
          available: Boolean(res?.available),
          detail: String(res?.detail || ""),
          ...(res?.meta ? { meta: res.meta } : {}),
        };
      } catch (err) {
        return {
          ...meta,
          available: false,
          detail: `探测失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }));
    return results;
  }

  async start(id, config = {}) {
    const driver = this.get(id);
    if (!driver) throw new Error(`未找到传输驱动：${id}`);
    return await driver.start(config);
  }

  async stop(id) {
    const driver = this.get(id);
    if (!driver) throw new Error(`未找到传输驱动：${id}`);
    return await driver.stop();
  }

  async stopAll() {
    await Promise.all([...this._drivers.values()].map((d) => Promise.resolve(d.stop()).catch(() => {})));
  }

  async status(id) {
    if (id !== undefined) {
      const driver = this.get(id);
      if (!driver) throw new Error(`未找到传输驱动：${id}`);
      const st = await driver.status();
      return { id: driver.id, label: driver.label, ...st };
    }
    const entries = await Promise.all(this.list().map(async (meta) => {
      const driver = this._drivers.get(meta.id);
      const st = await driver.status().catch((err) => ({
        running: false,
        publicBaseUrl: "",
        error: err instanceof Error ? err.message : String(err),
      }));
      return { ...meta, ...st };
    }));
    return entries;
  }

  loadCommunityPlugins(exoHome) {
    const loaded = [];
    const errors = [];
    if (!exoHome || typeof exoHome !== "string") return { loaded, errors };
    const dir = join(exoHome, "transports");
    if (!existsSync(dir)) return { loaded, errors };

    let files = [];
    try {
      files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".json")).sort();
    } catch (err) {
      errors.push({ file: dir, error: err instanceof Error ? err.message : String(err) });
      return { loaded, errors };
    }

    for (const file of files) {
      const fullPath = join(dir, file);
      try {
        const raw = JSON.parse(readFileSync(fullPath, "utf8"));
        const adapter = createCommunityManifestTransport(raw, {
          manifestPath: fullPath,
          fetchFn: this._deps.fetchFn,
          spawnFn: this._deps.spawnFn,
        });
        this.register(adapter, { override: true });
        loaded.push({ id: adapter.id, label: adapter.label, manifestPath: fullPath });
      } catch (err) {
        errors.push({ file: fullPath, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { loaded, errors };
  }
}

export function createRelayTransportRegistry(options = {}) {
  const registry = new RelayTransportRegistry(options);
  if (options.registerBuiltins !== false) {
    registry.register(createUnifiedRelayTransport(options));
    registry.register(createSshReverseTransport(options));
    registry.register(createFrpTransport(options));
    registry.register(createCloudflaredTransport(options));
    registry.register(createDirectLanIpv6Transport(options));
  }
  if (options.exoHome) {
    registry.loadCommunityPlugins(options.exoHome);
  }
  return registry;
}
