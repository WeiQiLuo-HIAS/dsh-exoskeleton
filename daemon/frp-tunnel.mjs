/**
 * First-class Aliyun / self-hosted frp tunnel management, one-click server deployment script,
 * and loopback-confined E2EE-only FRP ingress guard (`daemon/frp-tunnel.mjs`).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { delimiter, dirname, join } from "node:path";
import { atomicWriteJson, headerValue } from "./e2ee-codec.mjs";

const DEFAULT_SERVER_PORT = 7000, DEFAULT_REMOTE_PORT = 18957, DEFAULT_INGRESS_PORT = 18958, DEFAULT_FRP_VERSION = "0.61.1";
const E2EE_426_ERROR = "远程访问必须使用端到端加密通道（exo-e2ee-v1）";
const E2EE_426_HINT = "这是外骨骼公网加密安全门卫，不支持浏览器明文直接打开。请在电脑端外骨骼点击「手机配对」，把配对链接或 6 位连接码粘贴到手机 ShellMind App 中使用。";
const FRPC_INSTALL_HINT = "请下载官方 frp（github.com/fatedier/frp/releases）并将 frpc.exe 放入 PATH 或在配置中填写 frpcBinPath";
const SAFE_HOST_RE = /^[a-zA-Z0-9._:\[\]-]{1,120}$/, SAFE_DOMAIN_RE = /^[a-zA-Z0-9.-]{1,120}$/, SAFE_TOKEN_RE = /^[a-zA-Z0-9._-]{16,128}$/;

const clampPort = (v, fb) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fb; };
const genStrongToken = () => randomBytes(32).toString("hex");
const hasRemoteProxyHdr = (req) => Boolean(headerValue(req, "x-forwarded-for") || headerValue(req, "x-real-ip") || headerValue(req, "cf-connecting-ip") || headerValue(req, "forwarded") || headerValue(req, "x-exo-via"));
const stripHostInput = (raw) => { let s = typeof raw === "string" ? raw.trim() : ""; if (!s) return ""; if (/^https?:\/\//i.test(s)) { try { s = new URL(s).hostname; } catch {} } return s.replace(/\/+$/, ""); };
const derivePublicBaseUrl = ({ serverAddr, remotePort, customDomain }) => (customDomain ? `https://${customDomain}` : (!serverAddr ? "" : `http://${serverAddr.includes(":") && !serverAddr.startsWith("[") ? `[${serverAddr}]` : serverAddr}:${remotePort}`));
export const maskAuthToken = (token) => { const s = typeof token === "string" ? token.trim() : ""; return !s ? "" : (s.length <= 10 ? "••••••••" : `${s.slice(0, 4)}••••${s.slice(-4)}`); };

export function normalizeFrpConfig(raw = {}, existing = null) {
  const prev = existing && typeof existing === "object" ? existing : {};
  const inp = raw && typeof raw === "object" ? raw : {};
  const enabled = inp.enabled !== undefined ? Boolean(inp.enabled) : Boolean(prev.enabled);
  const serverAddr = inp.serverAddr !== undefined ? stripHostInput(inp.serverAddr) : stripHostInput(prev.serverAddr || "");
  if (serverAddr && !SAFE_HOST_RE.test(serverAddr)) throw new Error("服务器地址格式无效，请填写公网 IP 或域名");
  const customDomain = inp.customDomain !== undefined ? stripHostInput(inp.customDomain).toLowerCase() : stripHostInput(prev.customDomain || "").toLowerCase();
  if (customDomain && (!SAFE_DOMAIN_RE.test(customDomain) || !customDomain.includes("."))) throw new Error("自定义域名格式无效");
  const serverPort = inp.serverPort !== undefined ? clampPort(inp.serverPort, 0) : clampPort(prev.serverPort, DEFAULT_SERVER_PORT);
  if (!serverPort) throw new Error("服务器控制端口必须在 1-65535 之间");
  const remotePort = inp.remotePort !== undefined ? clampPort(inp.remotePort, 0) : clampPort(prev.remotePort, DEFAULT_REMOTE_PORT);
  if (!remotePort) throw new Error("公网映射端口必须在 1-65535 之间");
  const localIngressPort = inp.localIngressPort !== undefined ? clampPort(inp.localIngressPort, 0) : clampPort(prev.localIngressPort, DEFAULT_INGRESS_PORT);
  if (!localIngressPort) throw new Error("本地受限入口端口必须在 1-65535 之间");
  const useTls = inp.useTls !== undefined ? Boolean(inp.useTls) : (prev.useTls !== undefined ? Boolean(prev.useTls) : true);
  let authToken = typeof prev.authToken === "string" && SAFE_TOKEN_RE.test(prev.authToken) ? prev.authToken : genStrongToken();
  if (inp.regenerateToken === true) authToken = genStrongToken();
  else if (typeof inp.authToken === "string" && inp.authToken.trim() && !inp.authToken.includes("••••")) {
    const c = inp.authToken.trim();
    if (!SAFE_TOKEN_RE.test(c)) throw new Error("frp 连接密钥需为 16-128 位字母、数字、点、横杠或下划线");
    authToken = c;
  }
  const frpcBinPath = inp.frpcBinPath !== undefined ? String(inp.frpcBinPath || "").trim().slice(0, 320) : String(prev.frpcBinPath || "").trim().slice(0, 320);
  let publicBaseUrl = derivePublicBaseUrl({ serverAddr, remotePort, customDomain });
  if (typeof inp.publicBaseUrl === "string" && inp.publicBaseUrl.trim()) {
    let parsed; try { parsed = new URL(inp.publicBaseUrl.trim()); } catch { throw new Error("publicBaseUrl 不是合法的 http/https 地址"); }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("publicBaseUrl 仅支持 http 或 https");
    publicBaseUrl = parsed.origin;
  } else if (inp.serverAddr === undefined && inp.remotePort === undefined && inp.customDomain === undefined && typeof prev.publicBaseUrl === "string" && prev.publicBaseUrl.trim()) {
    publicBaseUrl = prev.publicBaseUrl.trim().replace(/\/+$/, "");
  }
  return { version: 1, enabled, serverAddr, serverPort, authToken, remotePort, localIngressPort, customDomain, useTls, publicBaseUrl, frpcBinPath, updatedAt: new Date().toISOString() };
}

export function buildFrpcToml(config, opts = {}) {
  const cfg = normalizeFrpConfig(config);
  const localPort = clampPort(opts.localPort ?? cfg.localIngressPort, DEFAULT_INGRESS_PORT);
  const proxy = cfg.customDomain
    ? `[[proxies]]\nname = "exoskeleton-e2ee"\ntype = "http"\nlocalIP = "127.0.0.1"\nlocalPort = ${localPort}\ncustomDomains = ["${cfg.customDomain}"]`
    : `[[proxies]]\nname = "exoskeleton-e2ee"\ntype = "tcp"\nlocalIP = "127.0.0.1"\nlocalPort = ${localPort}\nremotePort = ${cfg.remotePort}`;
  return `# 外骨骼电脑端 frpc 配置（TLS + exo-e2ee-v1 AES-256-GCM 双重加密）\n# 仅映射本机受限加密入口，非 E2EE 明文请求一律 426 物理拦截。\nserverAddr = "${cfg.serverAddr || "YOUR_SERVER_IP"}"\nserverPort = ${cfg.serverPort}\n\nauth.method = "token"\nauth.token = "${cfg.authToken}"\n\ntransport.tls.enable = ${cfg.useTls ? "true" : "false"}\n\n${proxy}\n`;
}

export function buildFrpsToml(config) {
  const cfg = normalizeFrpConfig(config);
  const vhost = cfg.customDomain ? `\nvhostHTTPPort = ${cfg.remotePort}\n` : "";
  return `# 外骨骼公网中转服务端 frps 配置（零明文、最小端口暴露、不启用公网面板）\nbindAddr = "0.0.0.0"\nbindPort = ${cfg.serverPort}\n\nauth.method = "token"\nauth.token = "${cfg.authToken}"\n\ntransport.tls.force = ${cfg.useTls ? "true" : "false"}\n\nallowPorts = [\n  { single = ${cfg.remotePort} }\n]\n${vhost}`;
}

export function buildAliyunFrpsInstallScript(config, opts = {}) {
  const cfg = normalizeFrpConfig(config);
  const ver = String(opts.frpVersion || DEFAULT_FRP_VERSION).replace(/[^0-9.]/g, "") || DEFAULT_FRP_VERSION;
  const frpsToml = buildFrpsToml(cfg).trimEnd();
  return [
    "#!/usr/bin/env bash", "set -euo pipefail",
    "# 外骨骼（Exoskeleton）个人 Linux 服务器一键安装中转服务脚本（支持 Ubuntu / Debian / CentOS / Alibaba Cloud Linux 等）",
    `FRP_VERSION="\${FRP_VERSION:-${ver}}"`, 'FRP_MIRROR="${FRP_DOWNLOAD_MIRROR:-https://github.com/fatedier/frp/releases/download}"',
    '[ "$(id -u)" -eq 0 ] || { echo "请使用 root 权限执行（如：sudo bash install-frps.sh）" >&2; exit 1; }',
    'case "$(uname -m)" in x86_64|amd64) ARCH="amd64" ;; aarch64|arm64) ARCH="arm64" ;; *) echo "暂不支持的架构: $(uname -m)" >&2; exit 1 ;; esac',
    'PKG="frp_${FRP_VERSION}_linux_${ARCH}"; URL="${FRP_MIRROR}/v${FRP_VERSION}/${PKG}.tar.gz"; TMP_DIR="$(mktemp -d)"; trap \'rm -rf "$TMP_DIR"\' EXIT',
    'echo "[1/4] 正在下载 frps v${FRP_VERSION} (${ARCH})..."',
    'if command -v curl >/dev/null 2>&1; then curl -fL --retry 3 --connect-timeout 15 -o "$TMP_DIR/frp.tar.gz" "$URL"; elif command -v wget >/dev/null 2>&1; then wget -O "$TMP_DIR/frp.tar.gz" "$URL"; else echo "缺少 curl 或 wget" >&2; exit 1; fi',
    'echo "[2/4] 正在安装 /usr/local/bin/frps 并写入受限配置..."',
    'tar -xzf "$TMP_DIR/frp.tar.gz" -C "$TMP_DIR" && install -m 0755 "$TMP_DIR/${PKG}/frps" /usr/local/bin/frps && mkdir -p /etc/frp',
    "cat > /etc/frp/frps.toml <<'EOF_FRPS_TOML'", frpsToml, "EOF_FRPS_TOML", "chmod 600 /etc/frp/frps.toml",
    'echo "[3/4] 正在注册 systemd 开机自启服务..."',
    "cat > /etc/systemd/system/exoskeleton-frps.service <<'EOF_SERVICE'\n[Unit]\nDescription=Exoskeleton Encrypted FRP Server (frps)\nAfter=network-online.target\nWants=network-online.target\n[Service]\nType=simple\nExecStart=/usr/local/bin/frps -c /etc/frp/frps.toml\nRestart=always\nRestartSec=3\nLimitNOFILE=65535\n[Install]\nWantedBy=multi-user.target\nEOF_SERVICE",
    "systemctl daemon-reload && systemctl enable --now exoskeleton-frps.service",
    'echo "[4/4] 安装完成！请在你的云服务器控制台防火墙/安全组放行以下 2 个 TCP 入方向端口："',
    `echo "  1) TCP ${cfg.serverPort}  （电脑端加密隧道控制口）"`,
    `echo "  2) TCP ${cfg.remotePort}  （手机端 E2EE 加密入口）"`,
    'echo "安全保障：已开启 TLS + AES-256-GCM 双重加密，服务器本身看不到明文。状态检查：systemctl status exoskeleton-frps.service --no-pager"', "",
  ].join("\n");
}

export function findFrpcBinary(env = process.env) {
  const dirs = String(env.PATH || env.Path || "").split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const d of dirs) for (const ext of exts) { const p = join(d, `frpc${ext}`); if (existsSync(p)) return p; }
  const fixed = process.platform === "win32"
    ? ["C:\\Program Files\\frp\\frpc.exe", "C:\\frp\\frpc.exe", ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "frp", "frpc.exe")] : []), ...(env.USERPROFILE ? [join(env.USERPROFILE, "scoop", "shims", "frpc.exe"), join(env.USERPROFILE, ".exoskeleton", "bin", "frpc.exe")] : [])]
    : (env.HOME ? [join(env.HOME, ".exoskeleton", "bin", "frpc")] : []);
  for (const p of fixed) if (existsSync(p)) return p;
  return "";
}

export function mountFrpTunnelRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountFrpTunnelRoutes requires WebServer.register()");
  const checkLocalAccess = typeof opts.checkLocalAccess === "function" ? opts.checkLocalAccess : () => ({ ok: true, status: 200, error: "" });
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const onPublicUrlChanged = typeof opts.onPublicUrlChanged === "function" ? opts.onPublicUrlChanged : () => {};
  const handleStreamUpgrade = typeof opts.handleStreamUpgrade === "function" ? opts.handleStreamUpgrade : null;
  const findFrpcFn = typeof opts.findFrpcFn === "function" ? opts.findFrpcFn : findFrpcBinary;
  const spawnFn = typeof opts.spawnFn === "function" ? opts.spawnFn : spawn;
  const fetchFn = typeof opts.fetchFn === "function" ? opts.fetchFn : globalThis.fetch;
  const startupWaitMs = Math.max(50, Math.min(8000, Number(opts.startupWaitMs) || 1200));
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? opts.exoHome.trim() : "";
  const configPath = typeof opts.configPath === "string" && opts.configPath.trim() ? opts.configPath.trim() : (exoHome ? join(exoHome, "frp-config.json") : "");
  const runtimeTomlPath = exoHome ? join(exoHome, "frpc.runtime.toml") : (configPath ? join(dirname(configPath), "frpc.runtime.toml") : "");
  const { readJsonBody, sendJson } = opts;

  let cfg = normalizeFrpConfig({});
  if (configPath && existsSync(configPath)) { try { cfg = normalizeFrpConfig(JSON.parse(readFileSync(configPath, "utf8"))); } catch { cfg = normalizeFrpConfig({}); } }
  else if (configPath) { try { atomicWriteJson(configPath, cfg); } catch {} }

  const procState = { proc: null, running: false, pid: 0, startedAt: "", lastExitCode: null, error: "", logTail: "" };
  const ingress = { server: null, port: 0, error: "" };
  let lastProbe = { checked: false, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: "", checkedAt: "", error: "" };

  const sanitizeConfig = (c = cfg) => ({
    enabled: c.enabled, serverAddr: c.serverAddr, serverPort: c.serverPort, remotePort: c.remotePort,
    localIngressPort: c.localIngressPort, customDomain: c.customDomain, useTls: c.useTls, publicBaseUrl: c.publicBaseUrl,
    frpcBinPath: c.frpcBinPath, hasAuthToken: Boolean(c.authToken), authTokenPreview: maskAuthToken(c.authToken), updatedAt: c.updatedAt,
  });
  const resolveFrpcBin = () => (cfg.frpcBinPath ? (existsSync(cfg.frpcBinPath) ? cfg.frpcBinPath : "") : (findFrpcFn() || ""));
  const resolveRelayKeeper = () => {
    if (!exoHome) return "";
    const p = join(exoHome, "bin", "start-aliyun-relay.mjs");
    return existsSync(p) ? p : "";
  };
  const readLiveRelayPid = () => {
    if (!exoHome) return 0;
    const pidPath = join(exoHome, "aliyun-relay.pid");
    if (!existsSync(pidPath)) return 0;
    try {
      const pid = Number(readFileSync(pidPath, "utf8").trim());
      if (!Number.isInteger(pid) || pid <= 0) return 0;
      process.kill(pid, 0);
      return pid;
    } catch { return 0; }
  };

  function getStatus() {
    const binPath = resolveFrpcBin();
    const relayKeeper = binPath ? "" : resolveRelayKeeper();
    const externalRelayPid = !procState.running && relayKeeper ? readLiveRelayPid() : 0;
    const effectiveRunning = procState.running || externalRelayPid > 0;
    const effectivePid = procState.running ? procState.pid : externalRelayPid;
    return {
      ok: true, config: sanitizeConfig(cfg),
      frpc: { installed: Boolean(binPath || relayKeeper), binPath: binPath || relayKeeper, mode: binPath ? "frpc" : (relayKeeper ? "ssh-relay" : "none"), running: effectiveRunning, pid: effectivePid, startedAt: procState.startedAt, lastExitCode: procState.lastExitCode, error: procState.error, logTail: procState.logTail, installHint: FRPC_INSTALL_HINT },
      ingress: { listening: Boolean(ingress.server && ingress.port > 0), port: ingress.port, error: ingress.error },
      probe: { ...lastProbe },
    };
  }

  async function closeIngress() {
    const srv = ingress.server; ingress.server = null; ingress.port = 0; ingress.error = "";
    if (!srv) return;
    await new Promise((done) => {
      const force = setTimeout(() => { try { srv.closeAllConnections?.(); } catch {} done(); }, 300);
      force.unref?.();
      try { srv.close(() => { clearTimeout(force); done(); }); srv.closeIdleConnections?.(); } catch { clearTimeout(force); done(); }
    });
  }

  async function ensureIngressListening(overridePort) {
    const desired = overridePort !== undefined ? overridePort : (opts.ingressPort !== undefined ? opts.ingressPort : cfg.localIngressPort);
    if (ingress.server && ingress.port > 0 && (desired === 0 || ingress.port === desired)) return ingress.port;
    await closeIngress();
    const srv = http.createServer((req, res) => {
      let pathname = "/"; try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch {}
      const method = (req.method || "GET").toUpperCase();
      if (method === "GET" && (pathname === "/api/exoskeleton/v1/e2ee/ping" || pathname === "/health")) { sendJson(res, 200, { ok: true, service: "exoskeleton-e2ee", protocol: "exo-e2ee-v1", e2eeRequired: true, via: "frp", serverTime: new Date().toISOString() }); return; }
      if (method === "POST" && pathname === "/api/exoskeleton/v1/e2ee") { req.headers["x-forwarded-for"] = headerValue(req, "x-forwarded-for") || "frp-tunnel"; req.headers["x-exo-via"] = "frp"; void webServer.dispatch(req, res); return; }
      if (String(headerValue(req, "accept")).includes("text/html")) { const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>外骨骼公网加密入口</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:0 20px;line-height:1.7;color:#1f2328"><h2>外骨骼公网加密安全门卫（HTTP 426）</h2><p>${E2EE_426_HINT}</p><p style="color:#656d76;font-size:13px">${E2EE_426_ERROR}</p></body></html>`; res.statusCode = 426; res.setHeader?.("content-type", "text/html; charset=utf-8"); res.end(html); return; }
      sendJson(res, 426, { ok: false, error: E2EE_426_ERROR, hint: E2EE_426_HINT });
    });
    srv.on("upgrade", (req, socket, head) => {
      let pathname = "/"; try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch {}
      if (pathname === "/api/exoskeleton/v1/e2ee/stream" && handleStreamUpgrade) {
        // Local request metadata, never taken from client-supplied headers.
        req.exoRestrictedIngress = true;
        req.headers["x-forwarded-for"] = headerValue(req, "x-forwarded-for") || "frp-tunnel"; req.headers["x-exo-via"] = "frp";
        if (handleStreamUpgrade(req, socket, head)) return;
      }
      const body = JSON.stringify({ ok: false, error: E2EE_426_ERROR });
      try { socket.end(`HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`); socket.destroy(); } catch {}
    });
    return new Promise((resolveListen, rejectListen) => {
      srv.once("error", (err) => { ingress.error = err.message; rejectListen(err); });
      srv.listen(desired, "127.0.0.1", () => { const addr = srv.address(); ingress.server = srv; ingress.port = typeof addr === "object" && addr ? addr.port : desired; ingress.error = ""; srv.unref?.(); resolveListen(ingress.port); });
    });
  }

  function stopFrpc() {
    const proc = procState.proc;
    procState.proc = null; procState.running = false; procState.pid = 0; procState.startedAt = "";
    if (proc) { try { proc.kill(); } catch {} }
    return getStatus();
  }

  async function startFrpc() {
    if (!cfg.serverAddr) return { status: 400, body: { ...getStatus(), ok: false, error: "请先填写个人中转服务器的公网 IP 或域名" } };
    const bin = resolveFrpcBin();
    const relayKeeper = bin ? "" : resolveRelayKeeper();
    if (!bin && !relayKeeper) return { status: 200, body: { ...getStatus(), ok: false, error: `本机未检测到 frpc 客户端。${FRPC_INSTALL_HINT}` } };
    if (procState.running && procState.proc) return { status: 200, body: getStatus() };
    stopFrpc();
    let activePort = cfg.localIngressPort;
    try { activePort = await ensureIngressListening(); } catch (err) { return { status: 500, body: { ...getStatus(), ok: false, error: `本地受限入口监听失败：${err.message}` } }; }
    if (relayKeeper) {
      const livePid = readLiveRelayPid();
      if (livePid > 0) {
        onPublicUrlChanged(cfg.publicBaseUrl, cfg);
        emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort, mode: "ssh-relay", reused: true });
        return { status: 200, body: getStatus() };
      }
      procState.error = ""; procState.logTail = ""; procState.lastExitCode = null;
      const relayProc = spawnFn(process.execPath, [relayKeeper], {
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, EXOSKELETON_HOME: exoHome, EXO_RELAY_HOST: cfg.serverAddr, EXO_RELAY_REMOTE_PORT: String(cfg.remotePort), EXO_RELAY_LOCAL_PORT: String(activePort) },
      });
      procState.proc = relayProc; procState.running = true; procState.pid = Number(relayProc?.pid || 0); procState.startedAt = new Date().toISOString();
      relayProc.once("error", (e) => { procState.proc = null; procState.running = false; procState.pid = 0; procState.error = e.message; });
      relayProc.once("exit", (code) => { procState.proc = null; procState.running = false; procState.pid = 0; procState.lastExitCode = code ?? -1; });
      onPublicUrlChanged(cfg.publicBaseUrl, cfg);
      emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort, mode: "ssh-relay" });
      return { status: 200, body: getStatus() };
    }
    const targetToml = runtimeTomlPath || join(process.cwd(), ".frpc.runtime.toml");
    mkdirSync(dirname(targetToml), { recursive: true });
    writeFileSync(targetToml, buildFrpcToml(cfg, { localPort: activePort }), { encoding: "utf8", mode: 0o600 });
    return new Promise((done) => {
      let settled = false;
      const finish = (res) => { if (settled) return; settled = true; clearTimeout(timer); done(res); };
      procState.error = ""; procState.logTail = ""; procState.lastExitCode = null;
      const proc = spawnFn(bin, ["-c", targetToml], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      procState.proc = proc; procState.running = true; procState.pid = Number(proc?.pid || 0); procState.startedAt = new Date().toISOString();
      const notifyStarted = () => { onPublicUrlChanged(cfg.publicBaseUrl, cfg); emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort }); finish({ status: 200, body: getStatus() }); };
      const onChunk = (c) => { const txt = String(c); procState.logTail = `${procState.logTail}${txt}`.slice(-1200); if (/start proxy success|login to server success/i.test(txt)) notifyStarted(); };
      proc.stdout?.on("data", onChunk); proc.stderr?.on("data", onChunk);
      proc.once("error", (e) => { procState.proc = null; procState.running = false; procState.pid = 0; procState.error = e.message; finish({ status: 200, body: { ...getStatus(), ok: false, error: `frpc 启动失败：${e.message}` } }); });
      proc.once("exit", (code) => {
        procState.proc = null; procState.running = false; procState.pid = 0; procState.lastExitCode = code ?? -1;
        if (!settled) { procState.error = procState.logTail.trim() || `frpc 提前退出（退出码 ${procState.lastExitCode}）`; finish({ status: 200, body: { ...getStatus(), ok: false, error: procState.error } }); }
      });
      const timer = setTimeout(() => { if (procState.running) notifyStarted(); }, startupWaitMs);
      timer.unref?.();
    });
  }

  async function probePublicEndpoint(explicitUrl = "", timeoutMs = 4000) {
    const base = String(explicitUrl || cfg.publicBaseUrl || "").trim().replace(/\/+$/, "");
    const checkedAt = new Date().toISOString();
    if (!base) return (lastProbe = { checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: "", checkedAt, error: "尚未配置公网地址，无法探活" });
    let parsedBase;
    try { parsedBase = new URL(base); } catch { return (lastProbe = { checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: base, checkedAt, error: "公网探测地址格式无效，请提供合法的 http/https 地址" }); }
    if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
      return (lastProbe = { checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: base, checkedAt, error: "仅支持探测 http:// 或 https:// 公网入口地址" });
    }
    const safeOrigin = parsedBase.origin;
    const started = Date.now();
    const tryPath = async (p) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), Math.max(500, Math.min(10_000, Number(timeoutMs) || 4000)));
      t.unref?.();
      try {
        const res = await fetchFn(`${safeOrigin}${p}`, { method: "GET", headers: { accept: "application/json" }, signal: ctrl.signal });
        let data = {}; try { data = await res.json(); } catch {}
        return { status: res.status, data };
      } finally { clearTimeout(t); }
    };
    try {
      let r = await tryPath("/api/exoskeleton/v1/e2ee/ping");
      if (r.status === 404) r = await tryPath("/health");
      const latencyMs = Date.now() - started;
      lastProbe = r.status === 200 && r.data?.ok === true
        ? { checked: true, ok: true, reachable: true, e2eeVerified: Boolean(r.data.e2eeRequired), latencyMs, url: base, checkedAt, error: "" }
        : { checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs, url: base, checkedAt, error: `公网入口返回异常状态（HTTP ${r.status}），请检查 frpc 是否运行及服务器安全组端口` };
    } catch (err) {
      const msg = err?.name === "AbortError" ? "远程中转探测超时（请确认服务器防火墙/安全组已放行对应端口且中转服务正在运行）" : `无法连通远程入口：${err instanceof Error ? err.message : String(err)}`;
      lastProbe = { checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: Date.now() - started, url: base, checkedAt, error: msg };
    }
    return lastProbe;
  }

  const regLocal = (path, method, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      if (hasRemoteProxyHdr(req)) { sendJson(res, 403, { ok: false, error: "禁止从远程代理访问本机 frp 配置接口" }); return; }
      const g = checkLocalAccess(req);
      if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `仅支持 ${method}` }); return; }
      await fn(req, res);
    },
  });

  const disposers = [
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/v1/e2ee/ping", auth: "anonymous",
      handler: (req, res) => {
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        sendJson(res, 200, { ok: true, service: "exoskeleton-e2ee", protocol: "exo-e2ee-v1", e2eeRequired: true, serverTime: new Date().toISOString() });
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/remote/frp/config", auth: "anonymous",
      handler: async (req, res) => {
        if (hasRemoteProxyHdr(req)) { sendJson(res, 403, { ok: false, error: "禁止从远程代理访问本机 frp 配置接口" }); return; }
        const g = checkLocalAccess(req);
        if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        const m = (req.method || "GET").toUpperCase();
        if (m === "GET") { sendJson(res, 200, getStatus()); return; }
        if (m !== "POST") { res.setHeader?.("allow", "GET, POST"); sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST" }); return; }
        let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        try { cfg = normalizeFrpConfig(body, cfg); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        if (configPath) atomicWriteJson(configPath, cfg);
        if (cfg.enabled) { try { await ensureIngressListening(); } catch {} } else { stopFrpc(); await closeIngress(); }
        onPublicUrlChanged(cfg.enabled ? cfg.publicBaseUrl : "", cfg);
        emitEvent("frp.config.updated", { enabled: cfg.enabled, publicBaseUrl: cfg.publicBaseUrl, serverAddr: cfg.serverAddr, remotePort: cfg.remotePort });
        sendJson(res, 200, getStatus());
      },
    }),
    regLocal("/api/exoskeleton/remote/frp/server-script", "GET", (req, res) => {
      const script = buildAliyunFrpsInstallScript(cfg);
      if (new URL(req.url || "/", "http://127.0.0.1").searchParams.get("format") === "text") { res.statusCode = 200; res.setHeader?.("content-type", "text/x-shellscript; charset=utf-8"); res.setHeader?.("cache-control", "no-store"); res.end(script); return; }
      sendJson(res, 200, { ok: true, filename: "install-frps.sh", script, frpsToml: buildFrpsToml(cfg), ports: { serverPort: cfg.serverPort, remotePort: cfg.remotePort }, publicBaseUrl: cfg.publicBaseUrl });
    }),
    regLocal("/api/exoskeleton/remote/frp/client-config", "GET", (req, res) => {
      const localPort = ingress.port || cfg.localIngressPort, toml = buildFrpcToml(cfg, { localPort });
      if (new URL(req.url || "/", "http://127.0.0.1").searchParams.get("format") === "text") { res.statusCode = 200; res.setHeader?.("content-type", "text/plain; charset=utf-8"); res.setHeader?.("cache-control", "no-store"); res.end(toml); return; }
      sendJson(res, 200, { ok: true, filename: "frpc.toml", toml, localIngressPort: localPort, publicBaseUrl: cfg.publicBaseUrl, tlsEnabled: cfg.useTls });
    }),
    regLocal("/api/exoskeleton/remote/frp/start", "POST", async (_req, res) => { const r = await startFrpc(); sendJson(res, r.status, r.body); }),
    regLocal("/api/exoskeleton/remote/frp/stop", "POST", (_req, res) => sendJson(res, 200, stopFrpc())),
    regLocal("/api/exoskeleton/remote/frp/probe", "POST", async (req, res) => { let body = {}; try { body = await readJsonBody(req); } catch {} const probe = await probePublicEndpoint(body.url, body.timeoutMs); sendJson(res, 200, { ...probe, status: getStatus() }); }),
  ];

  if (cfg.enabled && opts.autoStartIngress !== false) {
    const ingressReady = ensureIngressListening().catch(() => {});
    if (cfg.publicBaseUrl) onPublicUrlChanged(cfg.publicBaseUrl, cfg);
    if (opts.autoStartTunnel === true && cfg.serverAddr) {
      void ingressReady.then(() => {
        if (resolveFrpcBin() || resolveRelayKeeper()) void startFrpc().catch(() => {});
      });
    }
  }

  return {
    getConfig: () => sanitizeConfig(cfg), getPublicBaseUrl: () => (cfg.enabled && cfg.publicBaseUrl ? cfg.publicBaseUrl : ""),
    getStatus, getIngressPort: () => ingress.port, ensureIngressListening, startFrpc, stopFrpc, probePublicEndpoint,
    async dispose() { stopFrpc(); await closeIngress(); while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
