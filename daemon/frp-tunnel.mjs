/**
 * First-class Aliyun / self-hosted frp tunnel management, one-click server deployment script,
 * and loopback-confined E2EE-only FRP ingress guard (`daemon/frp-tunnel.mjs`).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { atomicWriteJson, buildCleanTunnelEnv, headerValue } from "./e2ee-codec.mjs";

const execFileAsync = promisify(execFile);

const DEFAULT_SERVER_PORT = 7000, DEFAULT_REMOTE_PORT = 18957, DEFAULT_INGRESS_PORT = 18958, DEFAULT_FRP_VERSION = "0.61.1";
const DEFAULT_FRPC_RESTART_BASE_MS = 2000, DEFAULT_FRPC_RESTART_MAX_MS = 30_000, DEFAULT_MAX_FRPC_RESTARTS = 10;
const E2EE_426_ERROR = "远程访问必须使用端到端加密通道（exo-e2ee-v1）";
const E2EE_426_HINT = "这是外骨骼公网加密安全门卫，不支持浏览器明文直接打开。请在电脑端外骨骼点击「手机配对」，把配对链接或 6 位连接码粘贴到手机 ShellMind App 中使用。";
const FRPC_INSTALL_HINT = "请下载官方 frp（github.com/fatedier/frp/releases）并将 frpc.exe 放入 PATH 或在配置中填写 frpcBinPath";
const SSH_RELAY_RUNNING_HINT = "当前使用免客户端安全反向隧道，无需安装 frpc";
const NON_EXOSKELETON_ENDPOINT_ERROR = "公网入口返回的不是外骨骼服务（可能是校园网认证页或端口被其他服务占用）";
const SAFE_HOST_RE = /^[a-zA-Z0-9._:\[\]-]{1,120}$/, SAFE_DOMAIN_RE = /^[a-zA-Z0-9.-]{1,120}$/, SAFE_TOKEN_RE = /^[a-zA-Z0-9._-]{16,128}$/, SAFE_USER_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function isValidExoskeletonPingPayload(status, data) {
  return status === 200
    && data !== null
    && typeof data === "object"
    && !Array.isArray(data)
    && data.ok === true
    && data.service === "exoskeleton-e2ee"
    && data.protocol === "exo-e2ee-v1";
}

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
  const rawMode = inp.transportMode !== undefined ? String(inp.transportMode || "").trim().toLowerCase() : String(prev.transportMode || "").trim().toLowerCase();
  const transportMode = rawMode === "ssh-relay" || rawMode === "frpc" ? rawMode : "";
  const sshPort = inp.sshPort !== undefined ? clampPort(inp.sshPort, 22) : clampPort(prev.sshPort, 22);
  let publicBaseUrl = derivePublicBaseUrl({ serverAddr, remotePort, customDomain });
  if (typeof inp.publicBaseUrl === "string" && inp.publicBaseUrl.trim()) {
    let parsed; try { parsed = new URL(inp.publicBaseUrl.trim()); } catch { throw new Error("publicBaseUrl 不是合法的 http/https 地址"); }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("publicBaseUrl 仅支持 http 或 https");
    const basePath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
    publicBaseUrl = `${parsed.origin}${basePath}`;
  } else if (inp.serverAddr === undefined && inp.remotePort === undefined && inp.customDomain === undefined && typeof prev.publicBaseUrl === "string" && prev.publicBaseUrl.trim()) {
    publicBaseUrl = prev.publicBaseUrl.trim().replace(/\/+$/, "");
  }
  return { version: 1, enabled, serverAddr, serverPort, authToken, remotePort, localIngressPort, customDomain, useTls, publicBaseUrl, frpcBinPath, ...(transportMode ? { transportMode } : {}), ...(sshPort !== 22 ? { sshPort } : {}), updatedAt: new Date().toISOString() };
}

export function buildFrpcToml(config, opts = {}) {
  const cfg = normalizeFrpConfig(config);
  const localPort = clampPort(opts.localPort ?? cfg.localIngressPort, DEFAULT_INGRESS_PORT);
  const proxy = cfg.customDomain
    ? `[[proxies]]\nname = "exoskeleton-e2ee"\ntype = "http"\nlocalIP = "127.0.0.1"\nlocalPort = ${localPort}\ncustomDomains = ["${cfg.customDomain}"]`
    : `[[proxies]]\nname = "exoskeleton-e2ee"\ntype = "tcp"\nlocalIP = "127.0.0.1"\nlocalPort = ${localPort}\nremotePort = ${cfg.remotePort}`;
  return `# 外骨骼电脑端 frpc 配置（TLS + exo-e2ee-v1 AES-256-GCM 双重加密）\n# 仅映射本机受限加密入口，非 E2EE 明文请求一律 426 物理拦截。\nserverAddr = "${cfg.serverAddr || "YOUR_SERVER_IP"}"\nserverPort = ${cfg.serverPort}\nloginFailExit = false\n\nauth.method = "token"\nauth.token = "${cfg.authToken}"\n\ntransport.tls.enable = ${cfg.useTls ? "true" : "false"}\n\n${proxy}\n`;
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

export function resolveSshBin() {
  if (process.platform === "win32") {
    const winSsh = "C:\\Windows\\System32\\OpenSSH\\ssh.exe";
    if (existsSync(winSsh)) return winSsh;
  }
  return "ssh";
}

export function resolveSshKeygenBin() {
  if (process.platform === "win32") {
    const winKeygen = "C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe";
    if (existsSync(winKeygen)) return winKeygen;
  }
  return "ssh-keygen";
}

export function buildSshRelayServerSetupScript({ publicKey, remotePort = DEFAULT_REMOTE_PORT, relayUser = "exorelay" }) {
  const pub = String(publicKey || "").trim().replace(/[\r\n]+/g, "");
  if (!/^ssh-ed25519\s+[A-Za-z0-9+/=]+(?:\s+[^\r\n]*)?$/.test(pub)) {
    throw new Error("生成的 ed25519 公钥格式无效");
  }
  const port = clampPort(remotePort, DEFAULT_REMOTE_PORT);
  const user = SAFE_USER_RE.test(String(relayUser || "")) ? String(relayUser) : "exorelay";
  const authLine = `no-pty,no-agent-forwarding,no-X11-forwarding,no-user-rc,command="/bin/false" ${pub}`;
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `RELAY_USER="${user}"`,
    `REMOTE_PORT="${port}"`,
    'if [ "$(id -u)" -ne 0 ]; then echo "EXO_RELAY_ERR: 需要 root 权限（请使用 root 或免密 sudo 用户登录）" >&2; exit 1; fi',
    'if ! id -u "$RELAY_USER" >/dev/null 2>&1; then',
    '  useradd -m -s /bin/sh "$RELAY_USER" 2>/dev/null || adduser --disabled-password --gecos "" --shell /bin/sh "$RELAY_USER"',
    '  passwd -l "$RELAY_USER" >/dev/null 2>&1 || true',
    "fi",
    'RELAY_HOME="$(eval echo "~$RELAY_USER")"',
    'install -d -m 700 -o "$RELAY_USER" -g "$RELAY_USER" "$RELAY_HOME/.ssh"',
    'AUTH_FILE="$RELAY_HOME/.ssh/authorized_keys"',
    'touch "$AUTH_FILE"',
    "AUTH_LINE=$(cat <<'EOF_EXO_AUTH'",
    authLine,
    "EOF_EXO_AUTH",
    ")",
    'grep -Fq "$AUTH_LINE" "$AUTH_FILE" || printf "%s\\n" "$AUTH_LINE" >> "$AUTH_FILE"',
    'chown "$RELAY_USER:$RELAY_USER" "$AUTH_FILE" && chmod 600 "$AUTH_FILE"',
    'SSHD_CFG="/etc/ssh/sshd_config"',
    'BACKUP_CFG="/etc/ssh/sshd_config.exo-bak-$(date +%s)"',
    'cp -a "$SSHD_CFG" "$BACKUP_CFG"',
    'if grep -q "# BEGIN EXOSKELETON RELAY" "$SSHD_CFG"; then',
    '  awk \'/# BEGIN EXOSKELETON RELAY/{skip=1;next}/# END EXOSKELETON RELAY/{skip=0;next}!skip\' "$SSHD_CFG" > "${SSHD_CFG}.exo.tmp" && mv "${SSHD_CFG}.exo.tmp" "$SSHD_CFG"',
    "fi",
    "cat >> \"$SSHD_CFG\" <<'EOF_EXO_RELAY'",
    "",
    "# BEGIN EXOSKELETON RELAY",
    `Match User ${user}`,
    "  AllowTcpForwarding remote",
    "  GatewayPorts clientspecified",
    "  PermitTunnel no",
    "  X11Forwarding no",
    "  AllowAgentForwarding no",
    "  PermitTTY no",
    "  ForceCommand /bin/false",
    "  ClientAliveInterval 15",
    "  ClientAliveCountMax 3",
    "# END EXOSKELETON RELAY",
    "EOF_EXO_RELAY",
    'if ! sshd -t 2>/tmp/exo-sshd-check.err; then',
    '  mv "$BACKUP_CFG" "$SSHD_CFG"',
    '  echo "EXO_RELAY_ERR: sshd 配置校验失败，已自动回滚原配置：$(cat /tmp/exo-sshd-check.err)" >&2',
    "  exit 1",
    "fi",
    'rm -f "$BACKUP_CFG" /tmp/exo-sshd-check.err',
    "systemctl reload sshd 2>/dev/null || systemctl reload ssh 2>/dev/null || service sshd reload 2>/dev/null || service ssh reload 2>/dev/null || true",
    'if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then ufw allow "${REMOTE_PORT}/tcp" >/dev/null 2>&1 || true; fi',
    'if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --permanent --add-port="${REMOTE_PORT}/tcp" >/dev/null 2>&1 || true; firewall-cmd --reload >/dev/null 2>&1 || true; fi',
    'echo "EXO_RELAY_READY ${RELAY_USER} ${REMOTE_PORT}"',
    "",
  ].join("\n");
}

export function buildSshRelayKeeperScript({
  serverAddr,
  sshPort = 22,
  remotePort = DEFAULT_REMOTE_PORT,
  localIngressPort = DEFAULT_INGRESS_PORT,
  relayUser = "exorelay",
  publicBaseUrl = "",
} = {}) {
  const host = stripHostInput(serverAddr || "");
  const sPort = clampPort(sshPort, 22);
  const rPort = clampPort(remotePort, DEFAULT_REMOTE_PORT);
  const lPort = clampPort(localIngressPort, DEFAULT_INGRESS_PORT);
  const user = SAFE_USER_RE.test(String(relayUser || "")) ? String(relayUser) : "exorelay";
  const defaultPublicBase = typeof publicBaseUrl === "string" && publicBaseUrl.trim()
    ? publicBaseUrl.trim().replace(/\/+$/, "")
    : derivePublicBaseUrl({ serverAddr: host, remotePort: rPort, customDomain: "" });
  const defaultHealthUrl = defaultPublicBase ? `${defaultPublicBase}/api/exoskeleton/v1/e2ee/ping` : "";
  return [
    "#!/usr/bin/env node",
    "/**",
    " * Persistent zero-frpc OpenSSH reverse tunnel keeper for Exoskeleton.",
    ` * Maps local restricted E2EE ingress (127.0.0.1:${lPort}) -> ${host}:${rPort}.`,
    " * Pure Node ESM, zero external dependencies. Includes proxy env isolation, sleep/wake",
    " * detection, and active HTTP health probe to self-heal half-open zombie SSH tunnels.",
    " */",
    'import { spawn } from "node:child_process";',
    'import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";',
    'import http from "node:http";',
    'import https from "node:https";',
    'import { homedir } from "node:os";',
    'import { join } from "node:path";',
    "",
    'const EXO_HOME = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");',
    'const PID_FILE = join(EXO_HOME, "aliyun-relay.pid");',
    'const HEALTH_FILE = join(EXO_HOME, "aliyun-relay-health.json");',
    'const LOG_FILE = join(EXO_HOME, "aliyun-relay.log");',
    'const KEY_FILE = process.env.EXO_RELAY_KEY_FILE || join(EXO_HOME, "aliyun_relay_ed25519");',
    `const REMOTE_HOST = process.env.EXO_RELAY_HOST || ${JSON.stringify(host)};`,
    `const REMOTE_USER = process.env.EXO_RELAY_USER || ${JSON.stringify(user)};`,
    `const SSH_PORT = Number(process.env.EXO_RELAY_SSH_PORT || ${sPort});`,
    `const REMOTE_PORT = Number(process.env.EXO_RELAY_REMOTE_PORT || ${rPort});`,
    `const LOCAL_INGRESS_PORT = Number(process.env.EXO_RELAY_LOCAL_PORT || ${lPort});`,
    `const HEALTH_URL = process.env.EXO_RELAY_HEALTH_URL || ${JSON.stringify(defaultHealthUrl)};`,
    "const HEALTH_INTERVAL_MS = Math.max(5000, Number(process.env.EXO_RELAY_HEALTH_INTERVAL_MS || 30000));",
    "const HEALTH_TIMEOUT_MS = Math.max(1000, Number(process.env.EXO_RELAY_HEALTH_TIMEOUT_MS || 5000));",
    "const MAX_HEALTH_FAILURES = Math.max(1, Number(process.env.EXO_RELAY_MAX_HEALTH_FAILURES || 3));",
    'const SSH_BIN = process.platform === "win32" ? "C:\\\\Windows\\\\System32\\\\OpenSSH\\\\ssh.exe" : "ssh";',
    'const PROXY_ENV_KEYS = new Set(["http_proxy", "https_proxy", "all_proxy"]);',
    "",
    "function buildCleanTunnelEnv(baseEnv = process.env) {",
    "  const out = {};",
    "  for (const [k, v] of Object.entries(baseEnv || {})) {",
    "    if (v === undefined || PROXY_ENV_KEYS.has(k.toLowerCase())) continue;",
    "    out[k] = v;",
    "  }",
    "  return out;",
    "}",
    "",
    "mkdirSync(EXO_HOME, { recursive: true });",
    "const log = (msg) => {",
    '  const line = `[${new Date().toISOString()}] ${msg}\\n`;',
    '  try { appendFileSync(LOG_FILE, line, "utf8"); } catch {}',
    "};",
    "",
    "if (existsSync(PID_FILE)) {",
    "  try {",
    '    const oldPid = Number(readFileSync(PID_FILE, "utf8").trim());',
    "    if (Number.isInteger(oldPid) && oldPid > 0 && oldPid !== process.pid) {",
    "      process.kill(oldPid, 0);",
    "      log(`Keeper already running (pid=${oldPid}), exiting duplicate.`);",
    "      process.exit(0);",
    "    }",
    "  } catch { /* stale pid */ }",
    "}",
    'writeFileSync(PID_FILE, `${process.pid}\\n`, "utf8");',
    "",
    "let child = null;",
    "let childStartedAt = 0;",
    "let stopping = false;",
    "let backoffMs = 2000;",
    "let restartTimer = null;",
    "let healthTimer = null;",
    "let healthInFlight = false;",
    "let consecutiveFailures = 0;",
    'let lastHealthyAt = "";',
    "let lastTickAt = Date.now();",
    "",
    "function writeHealthSnapshot(healthy, reason = \"\") {",
    "  const nowIso = new Date().toISOString();",
    "  if (healthy) lastHealthyAt = nowIso;",
    "  try {",
    '    writeFileSync(HEALTH_FILE, JSON.stringify({ pid: process.pid, sshPid: Number(child?.pid || 0), healthy, checkedAt: nowIso, lastHealthyAt, consecutiveFailures, reason, updatedAt: nowIso }), "utf8");',
    "  } catch {}",
    "}",
    "",
    "function probeDirectPing(rawUrl, timeoutMs) {",
    "  return new Promise((resolveProbe) => {",
    "    let parsed;",
    '    try { parsed = new URL(rawUrl); } catch { resolveProbe({ ok: false, error: "invalid_url" }); return; }',
    '    const mod = parsed.protocol === "https:" ? https : http;',
    "    let settled = false;",
    "    const done = (val) => { if (settled) return; settled = true; clearTimeout(timer); resolveProbe(val); };",
    "    const req = mod.request(parsed, { method: \"GET\", headers: { accept: \"application/json\" } }, (res) => {",
    '      let body = "";',
    '      res.setEncoding("utf8");',
    "      res.on(\"data\", (chunk) => { if (body.length < 4096) body += chunk; });",
    '      res.on("end", () => {',
    "        let data = null;",
    "        try { data = JSON.parse(body); } catch {}",
    '        const valid = res.statusCode === 200 && data && typeof data === "object" && !Array.isArray(data) && data.ok === true && data.service === "exoskeleton-e2ee" && data.protocol === "exo-e2ee-v1";',
    '        done({ ok: valid, status: res.statusCode || 0, error: valid ? "" : `status_${res.statusCode || 0}` });',
    "      });",
    "    });",
    '    const timer = setTimeout(() => { try { req.destroy(); } catch {} done({ ok: false, error: "timeout" }); }, timeoutMs);',
    "    timer.unref?.();",
    '    req.on("error", (err) => done({ ok: false, error: err?.message || "request_error" }));',
    "    req.end();",
    "  });",
    "}",
    "",
    "async function runHealthCheck(wakeDetected = false) {",
    "  if (stopping || healthInFlight || !child || !HEALTH_URL) return;",
    "  if (!wakeDetected && Date.now() - childStartedAt < 10000) return;",
    "  healthInFlight = true;",
    "  try {",
    "    const localUrl = `http://127.0.0.1:${LOCAL_INGRESS_PORT}/api/exoskeleton/v1/e2ee/ping`;",
    "    const localProbe = await probeDirectPing(localUrl, Math.min(2500, HEALTH_TIMEOUT_MS));",
    "    if (!localProbe.ok) {",
    '      writeHealthSnapshot(false, `local_ingress_unreachable:${localProbe.error || "failed"}`);',
    "      return;",
    "    }",
    "    const remoteProbe = await probeDirectPing(HEALTH_URL, HEALTH_TIMEOUT_MS);",
    "    if (remoteProbe.ok) {",
    "      consecutiveFailures = 0;",
    '      writeHealthSnapshot(true, "ok");',
    "      return;",
    "    }",
    "    consecutiveFailures += 1;",
    "    const reason = wakeDetected ? `wake_probe_failed:${remoteProbe.error}` : `remote_probe_failed:${remoteProbe.error}`;",
    "    writeHealthSnapshot(false, reason);",
    "    if (wakeDetected || consecutiveFailures >= MAX_HEALTH_FAILURES) {",
    "      log(`Tunnel appears half-open/stale (${reason}, failures=${consecutiveFailures}); recycling ssh process.`);",
    "      consecutiveFailures = 0;",
    "      const staleChild = child;",
    "      if (staleChild && !staleChild.killed) { try { staleChild.kill(); } catch {} }",
    "    }",
    "  } finally {",
    "    healthInFlight = false;",
    "  }",
    "}",
    "",
    "function cleanup() {",
    "  stopping = true;",
    "  if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }",
    "  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }",
    "  if (child && !child.killed) { try { child.kill(); } catch {} }",
    "  try {",
    '    const cur = Number(readFileSync(PID_FILE, "utf8").trim());',
    "    if (cur === process.pid) unlinkSync(PID_FILE);",
    "  } catch {}",
    "  process.exit(0);",
    "}",
    "",
    'process.on("SIGINT", cleanup);',
    'process.on("SIGTERM", cleanup);',
    "",
    "function launch() {",
    "  if (stopping) return;",
    "  if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }",
    "  const args = [",
    '    "-N", "-T",',
    '    "-o", "BatchMode=yes",',
    '    "-o", "StrictHostKeyChecking=accept-new",',
    '    "-o", "ServerAliveInterval=15",',
    '    "-o", "ServerAliveCountMax=3",',
    '    "-o", "ExitOnForwardFailure=yes",',
    '    "-o", "TCPKeepAlive=yes",',
    '    "-o", "ConnectTimeout=12",',
    '    "-p", String(SSH_PORT),',
    '    "-i", KEY_FILE,',
    '    "-R", `0.0.0.0:${REMOTE_PORT}:127.0.0.1:${LOCAL_INGRESS_PORT}`,',
    "    `${REMOTE_USER}@${REMOTE_HOST}`,",
    "  ];",
    "  log(`Starting OpenSSH reverse tunnel -> ${REMOTE_HOST}:${REMOTE_PORT} => 127.0.0.1:${LOCAL_INGRESS_PORT}`);",
    "  const startedAt = Date.now();",
    "  childStartedAt = startedAt;",
    "  consecutiveFailures = 0;",
    '  child = spawn(SSH_BIN, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: buildCleanTunnelEnv(process.env) });',
    '  writeHealthSnapshot(true, "started");',
    '  child.stdout?.on("data", (buf) => { const t = buf.toString("utf8").trim(); if (t) log(`[ssh stdout] ${t.slice(0, 300)}`); });',
    '  child.stderr?.on("data", (buf) => { const t = buf.toString("utf8").trim(); if (t) log(`[ssh stderr] ${t.slice(0, 300)}`); });',
    '  child.on("exit", (code, sig) => {',
    "    const ranMs = Date.now() - startedAt;",
    "    log(`ssh exited (code=${code}, sig=${sig}, ranMs=${ranMs})`);",
    "    child = null;",
    '    writeHealthSnapshot(false, `ssh_exited:${code ?? sig ?? -1}`);',
    "    if (stopping) return;",
    "    backoffMs = ranMs > 30000 ? 2000 : Math.min(30000, backoffMs * 2);",
    "    restartTimer = setTimeout(launch, backoffMs);",
    "  });",
    '  child.on("error", (err) => { log(`ssh spawn error: ${err.message}`); });',
    "}",
    "",
    "healthTimer = setInterval(() => {",
    "  const now = Date.now();",
    "  const wakeDetected = now - lastTickAt > HEALTH_INTERVAL_MS + 15000;",
    "  lastTickAt = now;",
    "  void runHealthCheck(wakeDetected);",
    "}, HEALTH_INTERVAL_MS);",
    "healthTimer.unref?.();",
    "",
    "launch();",
    "",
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
  const execFileFn = typeof opts.execFileFn === "function" ? opts.execFileFn : execFileAsync;
  const deploySshRelayFn = typeof opts.deploySshRelayFn === "function" ? opts.deploySshRelayFn : null;
  const startupWaitMs = Math.max(50, Math.min(8000, Number(opts.startupWaitMs) || 1200));
  const frpcRestartBaseMs = Math.max(20, Math.min(30_000, Number(opts.frpcRestartBaseMs) || DEFAULT_FRPC_RESTART_BASE_MS));
  const frpcRestartMaxMs = Math.max(frpcRestartBaseMs, Math.min(120_000, Number(opts.frpcRestartMaxMs) || DEFAULT_FRPC_RESTART_MAX_MS));
  const maxFrpcRestarts = Number.isInteger(opts.maxFrpcRestarts) && opts.maxFrpcRestarts >= 0 ? opts.maxFrpcRestarts : DEFAULT_MAX_FRPC_RESTARTS;
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? opts.exoHome.trim() : "";
  const effectiveHome = exoHome || (typeof opts.configPath === "string" && opts.configPath.trim() ? dirname(opts.configPath.trim()) : join(homedir(), ".exoskeleton"));
  const configPath = typeof opts.configPath === "string" && opts.configPath.trim() ? opts.configPath.trim() : (exoHome ? join(exoHome, "frp-config.json") : "");
  const runtimeTomlPath = exoHome ? join(exoHome, "frpc.runtime.toml") : (configPath ? join(dirname(configPath), "frpc.runtime.toml") : "");
  const { readJsonBody, sendJson } = opts;

  let cfg = normalizeFrpConfig({});
  if (configPath && existsSync(configPath)) { try { cfg = normalizeFrpConfig(JSON.parse(readFileSync(configPath, "utf8"))); } catch { cfg = normalizeFrpConfig({}); } }
  else if (configPath) { try { atomicWriteJson(configPath, cfg); } catch {} }

  const procState = {
    proc: null, running: false, pid: 0, externalPid: 0, startedAt: "", lastExitCode: null, error: "", logTail: "",
    manualStop: false, disposed: false, restartTimer: null, restartAttempts: 0,
  };
  const ingress = { server: null, port: 0, error: "" };
  let probeSeq = 0;
  let configGen = 0;
  let lastProbe = { checked: false, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: "", checkedAt: "", error: "" };
  let lastReachable = { reachable: false, url: "", latencyMs: 0, checkedAt: "", verifiedAt: "", error: "" };
  let pairedHostVerified = { verified: false, verifiedAt: "", via: "", deviceId: "", keyId: "" };

  const sanitizeConfig = (c = cfg) => ({
    enabled: c.enabled, serverAddr: c.serverAddr, serverPort: c.serverPort, remotePort: c.remotePort,
    localIngressPort: c.localIngressPort, customDomain: c.customDomain, useTls: c.useTls, publicBaseUrl: c.publicBaseUrl,
    frpcBinPath: c.frpcBinPath, ...(c.transportMode ? { transportMode: c.transportMode } : {}),
    hasAuthToken: Boolean(c.authToken), authTokenPreview: maskAuthToken(c.authToken), updatedAt: c.updatedAt,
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
  const readRelayHealth = (livePid) => {
    if (!exoHome || !livePid) return null;
    const healthPath = join(exoHome, "aliyun-relay-health.json");
    if (!existsSync(healthPath)) return null;
    try {
      const data = JSON.parse(readFileSync(healthPath, "utf8"));
      if (!data || typeof data !== "object" || Number(data.pid) !== livePid) return null;
      return {
        healthy: data.healthy !== false,
        sshPid: Number(data.sshPid || 0),
        checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : "",
        lastHealthyAt: typeof data.lastHealthyAt === "string" ? data.lastHealthyAt : "",
        consecutiveFailures: Number(data.consecutiveFailures || 0),
        reason: typeof data.reason === "string" ? data.reason : "",
      };
    } catch { return null; }
  };
  const buildConfiguredState = (mode) => ({
    configured: Boolean(cfg.enabled && (cfg.serverAddr || cfg.publicBaseUrl)),
    enabled: Boolean(cfg.enabled),
    mode,
    publicBaseUrl: cfg.publicBaseUrl || "",
    updatedAt: cfg.updatedAt || "",
  });

  function clearRestartTimer() {
    if (procState.restartTimer) {
      clearTimeout(procState.restartTimer);
      procState.restartTimer = null;
    }
  }

  function recordPairedHostVerified(info = {}) {
    const verifiedAt = typeof info.verifiedAt === "string" && info.verifiedAt.trim()
      ? info.verifiedAt.trim()
      : new Date().toISOString();
    pairedHostVerified = {
      verified: true,
      verifiedAt,
      via: typeof info.via === "string" ? info.via.trim() : "",
      deviceId: typeof info.deviceId === "string" ? info.deviceId.trim() : "",
      keyId: typeof info.keyId === "string" ? info.keyId.trim() : "",
    };
    return { ...pairedHostVerified };
  }

  function getStatus() {
    const binPath = resolveFrpcBin();
    const relayKeeper = resolveRelayKeeper();
    const preferRelay = Boolean(relayKeeper && (cfg.transportMode === "ssh-relay" || !binPath));
    const mode = preferRelay ? "ssh-relay" : (binPath ? "frpc" : "none");
    const externalRelayPid = !procState.running && mode === "ssh-relay" ? readLiveRelayPid() : 0;
    const effectivePid = procState.running ? procState.pid : externalRelayPid;
    const relayHealth = mode === "ssh-relay" && effectivePid > 0 ? readRelayHealth(effectivePid) : null;
    const effectiveRunning = procState.running || (externalRelayPid > 0 && relayHealth?.healthy !== false);
    const installHint = mode === "ssh-relay" && effectiveRunning ? SSH_RELAY_RUNNING_HINT : FRPC_INSTALL_HINT;
    const effectiveError = procState.error || (relayHealth && relayHealth.healthy === false ? `SSH 反向隧道健康检查异常（${relayHealth.reason || "远端不可达"}），等待自动重拉` : "");
    return {
      ok: true, config: sanitizeConfig(cfg),
      frpc: {
        installed: mode !== "none", binPath: mode === "ssh-relay" ? relayKeeper : binPath, mode,
        running: effectiveRunning, pid: effectivePid, startedAt: procState.startedAt,
        lastExitCode: procState.lastExitCode, error: effectiveError, logTail: procState.logTail,
        installHint, restartAttempts: procState.restartAttempts,
        ...(relayHealth ? { relayHealth } : {}),
      },
      ingress: { listening: Boolean(ingress.server && ingress.port > 0), port: ingress.port, error: ingress.error },
      probe: { ...lastProbe },
      configured: buildConfiguredState(mode),
      lastReachable: { ...lastReachable },
      pairedHostVerified: { ...pairedHostVerified },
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

  function stopFrpc({ keepExternal = false } = {}) {
    configGen += 1;
    procState.manualStop = true;
    clearRestartTimer();
    procState.restartAttempts = 0;
    const proc = procState.proc;
    const trackedExtPid = procState.externalPid;
    procState.proc = null; procState.running = false; procState.pid = 0; procState.externalPid = 0; procState.startedAt = "";
    if (proc) { try { proc.kill(); } catch {} }
    if (!keepExternal) {
      const extPid = trackedExtPid || readLiveRelayPid();
      if (extPid > 0 && extPid !== process.pid) {
        try { process.kill(extPid); } catch {}
        if (exoHome) {
          try { rmSync(join(exoHome, "aliyun-relay.pid"), { force: true }); } catch {}
        }
      }
      onPublicUrlChanged("", cfg);
    }
    return getStatus();
  }

  function scheduleTunnelRestart(ranMs, expectedGen) {
    if (procState.manualStop || procState.disposed || !cfg.enabled || maxFrpcRestarts <= 0) return;
    if (expectedGen !== configGen) return;
    if (ranMs > 30_000) procState.restartAttempts = 0;
    if (procState.restartAttempts >= maxFrpcRestarts) {
      procState.error = procState.error || `隧道进程连续异常退出达上限（${maxFrpcRestarts} 次），已停止自动拉起`;
      return;
    }
    const attempt = procState.restartAttempts;
    procState.restartAttempts += 1;
    const delayMs = Math.min(frpcRestartMaxMs, frpcRestartBaseMs * (2 ** attempt));
    clearRestartTimer();
    procState.restartTimer = setTimeout(() => {
      procState.restartTimer = null;
      if (procState.manualStop || procState.disposed || !cfg.enabled || expectedGen !== configGen) return;
      void startFrpc({ isAutoRestart: true }).catch(() => {});
    }, delayMs);
    procState.restartTimer.unref?.();
  }

  async function startFrpc(startOpts = {}) {
    if (!cfg.serverAddr) return { status: 400, body: { ...getStatus(), ok: false, error: "请先填写个人中转服务器的公网 IP 或域名" } };
    const bin = resolveFrpcBin();
    const relayKeeper = resolveRelayKeeper();
    const useRelay = Boolean(relayKeeper && (cfg.transportMode === "ssh-relay" || !bin));
    if (!bin && !relayKeeper) return { status: 200, body: { ...getStatus(), ok: false, error: `本机未检测到 frpc 客户端。${FRPC_INSTALL_HINT}` } };
    if (procState.running && procState.proc) return { status: 200, body: getStatus() };
    const prevAttempts = startOpts?.isAutoRestart ? procState.restartAttempts : 0;
    stopFrpc({ keepExternal: useRelay });
    procState.manualStop = false;
    procState.restartAttempts = prevAttempts;
    const runGen = configGen;
    let activePort = cfg.localIngressPort;
    try { activePort = await ensureIngressListening(); } catch (err) { return { status: 500, body: { ...getStatus(), ok: false, error: `本地受限入口监听失败：${err.message}` } }; }
    if (useRelay) {
      const livePid = readLiveRelayPid();
      const liveHealth = livePid > 0 ? readRelayHealth(livePid) : null;
      if (livePid > 0 && liveHealth?.healthy !== false) {
        procState.externalPid = livePid;
        onPublicUrlChanged(cfg.publicBaseUrl, cfg);
        emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort, mode: "ssh-relay", reused: true, pid: livePid });
        return { status: 200, body: getStatus() };
      }
      procState.error = ""; procState.logTail = ""; procState.lastExitCode = null;
      const startedAtMs = Date.now();
      const relayEnv = buildCleanTunnelEnv(process.env, {
        EXOSKELETON_HOME: effectiveHome,
        EXO_RELAY_HOST: cfg.serverAddr,
        EXO_RELAY_SSH_PORT: String(cfg.sshPort || 22),
        EXO_RELAY_REMOTE_PORT: String(cfg.remotePort),
        EXO_RELAY_LOCAL_PORT: String(activePort),
        ...(cfg.publicBaseUrl ? { EXO_RELAY_HEALTH_URL: `${cfg.publicBaseUrl}/api/exoskeleton/v1/e2ee/ping` } : {}),
      });
      const relayProc = spawnFn(process.execPath, [relayKeeper], {
        stdio: "ignore",
        windowsHide: true,
        env: relayEnv,
      });
      procState.proc = relayProc; procState.running = true; procState.pid = Number(relayProc?.pid || 0); procState.startedAt = new Date().toISOString();
      relayProc.once("error", (e) => {
        if (procState.proc === relayProc) { procState.proc = null; procState.running = false; procState.pid = 0; }
        procState.error = e.message;
      });
      relayProc.once("exit", (code) => {
        const isCurrent = procState.proc === relayProc;
        if (isCurrent) { procState.proc = null; procState.running = false; procState.pid = 0; procState.lastExitCode = code ?? -1; onPublicUrlChanged("", cfg); }
        if (isCurrent && !procState.manualStop && !procState.disposed) {
          scheduleTunnelRestart(Date.now() - startedAtMs, runGen);
        }
      });
      onPublicUrlChanged(cfg.publicBaseUrl, cfg);
      emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort, mode: "ssh-relay" });
      return { status: 200, body: getStatus() };
    }
    const targetToml = runtimeTomlPath || join(process.cwd(), ".frpc.runtime.toml");
    mkdirSync(dirname(targetToml), { recursive: true });
    writeFileSync(targetToml, buildFrpcToml(cfg, { localPort: activePort }), { encoding: "utf8", mode: 0o600 });
    return new Promise((done) => {
      let settled = false;
      const startedAtMs = Date.now();
      const finish = (res) => { if (settled) return; settled = true; clearTimeout(timer); done(res); };
      procState.error = ""; procState.logTail = ""; procState.lastExitCode = null;
      const proc = spawnFn(bin, ["-c", targetToml], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: buildCleanTunnelEnv(process.env),
      });
      procState.proc = proc; procState.running = true; procState.pid = Number(proc?.pid || 0); procState.startedAt = new Date().toISOString();
      const notifyStarted = () => { onPublicUrlChanged(cfg.publicBaseUrl, cfg); emitEvent("frp.started", { publicBaseUrl: cfg.publicBaseUrl, ingressPort: activePort }); finish({ status: 200, body: getStatus() }); };
      const onChunk = (c) => { const txt = String(c); procState.logTail = `${procState.logTail}${txt}`.slice(-1200); if (/start proxy success|login to server success/i.test(txt)) notifyStarted(); };
      proc.stdout?.on("data", onChunk); proc.stderr?.on("data", onChunk);
      proc.once("error", (e) => {
        if (procState.proc === proc) { procState.proc = null; procState.running = false; procState.pid = 0; }
        procState.error = e.message;
        finish({ status: 200, body: { ...getStatus(), ok: false, error: `frpc 启动失败：${e.message}` } });
      });
      proc.once("exit", (code) => {
        const isCurrent = procState.proc === proc;
        if (isCurrent) { procState.proc = null; procState.running = false; procState.pid = 0; procState.lastExitCode = code ?? -1; onPublicUrlChanged("", cfg); }
        if (!settled) {
          procState.error = procState.logTail.trim() || `frpc 提前退出（退出码 ${procState.lastExitCode}）`;
          finish({ status: 200, body: { ...getStatus(), ok: false, error: procState.error } });
        } else if (isCurrent && !procState.manualStop && !procState.disposed) {
          procState.error = procState.logTail.trim() || `frpc 运行中断开退出（退出码 ${procState.lastExitCode}），正在自动重连`;
          scheduleTunnelRestart(Date.now() - startedAtMs, runGen);
        }
      });
      const timer = setTimeout(() => { if (procState.running && procState.proc === proc) notifyStarted(); }, startupWaitMs);
      timer.unref?.();
    });
  }

  async function probePublicEndpoint(explicitUrl = "", timeoutMs = 4000) {
    const seq = ++probeSeq;
    const gen = configGen;
    const base = String(explicitUrl || cfg.publicBaseUrl || "").trim().replace(/\/+$/, "");
    const checkedAt = new Date().toISOString();
    const binPath = resolveFrpcBin();
    const relayKeeper = resolveRelayKeeper();
    const mode = Boolean(relayKeeper && (cfg.transportMode === "ssh-relay" || !binPath)) ? "ssh-relay" : (binPath ? "frpc" : "none");

    const commit = (probeResult) => {
      const isLatest = seq === probeSeq && gen === configGen;
      if (isLatest) {
        lastProbe = probeResult;
        lastReachable = {
          reachable: Boolean(probeResult.reachable),
          url: probeResult.url,
          latencyMs: probeResult.latencyMs,
          checkedAt: probeResult.checkedAt,
          verifiedAt: probeResult.reachable ? probeResult.checkedAt : lastReachable.verifiedAt,
          error: probeResult.error,
        };
      }
      return {
        ...probeResult,
        ...(isLatest ? {} : { stale: true }),
        configured: buildConfiguredState(mode),
        lastReachable: { ...lastReachable },
        pairedHostVerified: { ...pairedHostVerified },
      };
    };

    if (!base) {
      return commit({ checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: "", checkedAt, error: "尚未配置公网地址，无法探活" });
    }
    let parsedBase;
    try { parsedBase = new URL(base); } catch {
      return commit({ checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: base, checkedAt, error: "公网探测地址格式无效，请提供合法的 http/https 地址" });
    }
    if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
      return commit({ checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: base, checkedAt, error: "仅支持探测 http:// 或 https:// 公网入口地址" });
    }
    const basePath = parsedBase.pathname && parsedBase.pathname !== "/" ? parsedBase.pathname.replace(/\/+$/, "") : "";
    const safeBase = `${parsedBase.origin}${basePath}`;
    const started = Date.now();
    const tryPath = async (p) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), Math.max(500, Math.min(10_000, Number(timeoutMs) || 4000)));
      t.unref?.();
      try {
        const res = await fetchFn(`${safeBase}${p}`, { method: "GET", headers: { accept: "application/json" }, signal: ctrl.signal });
        let data = null;
        let jsonParseFailed = false;
        try { data = await res.json(); } catch { jsonParseFailed = true; data = null; }
        return { status: res.status, data, jsonParseFailed };
      } finally { clearTimeout(t); }
    };
    try {
      let r = await tryPath("/api/exoskeleton/v1/e2ee/ping");
      if (r.status === 404) r = await tryPath("/health");
      const latencyMs = Date.now() - started;
      if (isValidExoskeletonPingPayload(r.status, r.data)) {
        // Plaintext /ping only proves reachability to an exoskeleton ingress; it NEVER proves
        // paired-key E2EE cryptographic verification (`e2eeVerified` must stay false here).
        return commit({
          checked: true, ok: true, reachable: true, e2eeVerified: false,
          e2eeRequired: Boolean(r.data.e2eeRequired), service: r.data.service, protocol: r.data.protocol,
          latencyMs, url: base, checkedAt, error: "",
        });
      }
      const error = r.status === 200
        ? NON_EXOSKELETON_ENDPOINT_ERROR
        : `公网入口返回异常状态（HTTP ${r.status}），请检查隧道是否运行及服务器安全组端口`;
      return commit({ checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs, url: base, checkedAt, error });
    } catch (err) {
      const msg = err?.name === "AbortError" ? "远程中转探测超时（请确认服务器防火墙/安全组已放行对应端口且中转服务正在运行）" : `无法连通远程入口：${err instanceof Error ? err.message : String(err)}`;
      return commit({ checked: true, ok: false, reachable: false, e2eeVerified: false, latencyMs: Date.now() - started, url: base, checkedAt, error: msg });
    }
  }

  async function ensureRelayEd25519Keypair({ regenerate = false } = {}) {
    mkdirSync(effectiveHome, { recursive: true });
    const keyPath = join(effectiveHome, "aliyun_relay_ed25519");
    const pubPath = `${keyPath}.pub`;
    if (regenerate) {
      rmSync(keyPath, { force: true });
      rmSync(pubPath, { force: true });
    }
    if (!existsSync(keyPath) || !existsSync(pubPath)) {
      rmSync(keyPath, { force: true });
      rmSync(pubPath, { force: true });
      await execFileFn(resolveSshKeygenBin(), ["-t", "ed25519", "-N", "", "-C", "exoskeleton-aliyun-relay", "-f", keyPath], { windowsHide: true, timeout: 15_000 });
      try { chmodSync(keyPath, 0o600); } catch {}
    }
    if (!existsSync(pubPath)) throw new Error("未能生成专用 ed25519 隧道公钥，请确认本机已安装 OpenSSH 客户端");
    const publicKey = readFileSync(pubPath, "utf8").trim();
    return { keyPath, pubPath, publicKey };
  }

  async function runSshRemoteSetup({ host, user, sshPort, keyPath, privateKey, password, script, timeoutMs = 45_000 }) {
    const tmpFiles = [];
    try {
      let effectiveKey = keyPath;
      if (!effectiveKey && privateKey) {
        const tmpKey = join(tmpdir(), `exo-ssh-key-${randomBytes(8).toString("hex")}`);
        writeFileSync(tmpKey, `${privateKey.replace(/\r\n/g, "\n").trim()}\n`, { encoding: "utf8", mode: 0o600 });
        try { chmodSync(tmpKey, 0o600); } catch {}
        tmpFiles.push(tmpKey);
        effectiveKey = tmpKey;
      }
      const args = ["-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15", "-p", String(sshPort)];
      const env = buildCleanTunnelEnv(process.env);
      if (effectiveKey) {
        args.push("-o", "BatchMode=yes", "-i", effectiveKey);
      } else if (password) {
        const isWin = process.platform === "win32";
        const askpassPath = join(tmpdir(), `exo-askpass-${randomBytes(8).toString("hex")}${isWin ? ".cmd" : ".sh"}`);
        const askpassBody = isWin
          ? `@echo off\r\n"${process.execPath}" -e "process.stdout.write(process.env.EXO_SSH_PASS || '')" \r\n`
          : '#!/bin/sh\nprintf "%s\\n" "$EXO_SSH_PASS"\n';
        writeFileSync(askpassPath, askpassBody, { encoding: "utf8", mode: 0o700 });
        try { chmodSync(askpassPath, 0o700); } catch {}
        tmpFiles.push(askpassPath);
        env.SSH_ASKPASS = askpassPath;
        env.SSH_ASKPASS_REQUIRE = "force";
        env.DISPLAY = "exo:0";
        env.EXO_SSH_PASS = password;
        args.push("-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive");
      } else {
        args.push("-o", "BatchMode=yes");
      }
      const remoteCmd = user === "root" ? "bash -s" : "sudo -n bash -s";
      args.push(`${user}@${host}`, remoteCmd);

      return await new Promise((resolveRun, rejectRun) => {
        const child = spawnFn(resolveSshBin(), args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env });
        let stdout = "", stderr = "", done = false;
        const finish = (err, val) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (err) rejectRun(err);
          else resolveRun(val);
        };
        const timer = setTimeout(() => { try { child.kill(); } catch {} finish(new Error("SSH 自动部署超时，请检查服务器网络与登录凭据")); }, timeoutMs);
        timer.unref?.();
        child.stdout?.on("data", (c) => { stdout = `${stdout}${String(c)}`.slice(-8000); });
        child.stderr?.on("data", (c) => { stderr = `${stderr}${String(c)}`.slice(-8000); });
        child.once("error", (err) => finish(new Error(`无法启动本机 SSH 客户端：${err.message}`)));
        child.once("close", (code) => {
          if (code === 0) finish(null, { stdout, stderr });
          else {
            const detail = stderr.trim() || stdout.trim() || `SSH 退出码 ${code}`;
            const msg = /permission denied|publickey|authentication failed/i.test(detail)
              ? "SSH 登录认证未通过，请检查服务器 IP、登录名及私钥或密码是否正确"
              : detail.slice(-500);
            finish(new Error(msg));
          }
        });
        child.stdin?.end(script, "utf8");
      });
    } finally {
      for (const f of tmpFiles) { try { rmSync(f, { force: true }); } catch {} }
    }
  }

  async function autoDeploySshRelay(body = {}) {
    const serverAddr = stripHostInput(body.serverAddr || body.host || "");
    if (!serverAddr || !SAFE_HOST_RE.test(serverAddr)) {
      return { status: 400, body: { ok: false, error: "请填写有效的服务器公网 IP 或域名" } };
    }
    const user = String(body.user || body.sshUser || "root").trim() || "root";
    if (!SAFE_USER_RE.test(user)) {
      return { status: 400, body: { ok: false, error: "SSH 登录名格式无效" } };
    }
    const sshPort = clampPort(body.sshPort, 22);
    const remotePort = clampPort(body.remotePort, cfg.remotePort || DEFAULT_REMOTE_PORT);
    const localIngressPort = clampPort(body.localIngressPort, cfg.localIngressPort || DEFAULT_INGRESS_PORT);
    const customDomain = body.customDomain !== undefined ? stripHostInput(body.customDomain).toLowerCase() : cfg.customDomain;
    const keyPath = typeof (body.keyPath || body.privateKeyPath) === "string" ? String(body.keyPath || body.privateKeyPath).trim() : "";
    const privateKey = typeof body.privateKey === "string" ? body.privateKey.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (keyPath && !existsSync(keyPath)) {
      return { status: 400, body: { ok: false, error: `未找到指定的 SSH 私钥文件：${keyPath}` } };
    }

    let keypair;
    try {
      keypair = await ensureRelayEd25519Keypair({ regenerate: body.regenerateKey === true });
    } catch (err) {
      return { status: 500, body: { ok: false, error: `生成专用隧道密钥失败：${err instanceof Error ? err.message : String(err)}` } };
    }

    const setupScript = buildSshRelayServerSetupScript({ publicKey: keypair.publicKey, remotePort, relayUser: "exorelay" });
    try {
      if (deploySshRelayFn) {
        await deploySshRelayFn({ host: serverAddr, user, sshPort, keyPath, hasPrivateKey: Boolean(privateKey), hasPassword: Boolean(password), remotePort, publicKey: keypair.publicKey, script: setupScript });
      } else {
        await runSshRemoteSetup({ host: serverAddr, user, sshPort, keyPath, privateKey, password, script: setupScript });
      }
    } catch (err) {
      return { status: 502, body: { ok: false, error: err instanceof Error ? err.message : String(err), keyPath: keypair.keyPath } };
    }

    const keeperPath = join(effectiveHome, "bin", "start-aliyun-relay.mjs");
    mkdirSync(dirname(keeperPath), { recursive: true });
    const nextPublicBaseUrl = derivePublicBaseUrl({ serverAddr, remotePort, customDomain });
    writeFileSync(keeperPath, buildSshRelayKeeperScript({ serverAddr, sshPort, remotePort, localIngressPort, relayUser: "exorelay", publicBaseUrl: nextPublicBaseUrl }), { encoding: "utf8", mode: 0o700 });

    const oldExternalPid = readLiveRelayPid();
    stopFrpc();
    if (oldExternalPid > 0) {
      try { process.kill(oldExternalPid); } catch {}
      try { rmSync(join(effectiveHome, "aliyun-relay.pid"), { force: true }); } catch {}
    }

    const prevPublicBase = cfg.publicBaseUrl;
    try {
      cfg = normalizeFrpConfig({
        enabled: true,
        serverAddr,
        sshPort,
        remotePort,
        localIngressPort,
        customDomain,
        transportMode: "ssh-relay",
      }, cfg);
    } catch (err) {
      return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
    }
    configGen += 1;
    if (prevPublicBase !== cfg.publicBaseUrl) {
      pairedHostVerified = { ...pairedHostVerified, verified: false };
    }
    if (configPath) atomicWriteJson(configPath, cfg);
    emitEvent("frp.config.updated", { enabled: cfg.enabled, publicBaseUrl: cfg.publicBaseUrl, serverAddr: cfg.serverAddr, remotePort: cfg.remotePort, mode: "ssh-relay" });

    const started = await startFrpc();
    if (started.status >= 400 || started.body?.ok === false) {
      return { status: started.status, body: { ...started.body, keyPath: keypair.keyPath, keeperPath } };
    }

    const probeWaitMs = Math.min(1200, startupWaitMs);
    await new Promise((r) => setTimeout(r, Math.min(250, probeWaitMs)));
    let probe = await probePublicEndpoint(cfg.publicBaseUrl, Math.min(4000, Number(body.timeoutMs) || 3500));
    if (!probe.reachable && !deploySshRelayFn) {
      await new Promise((r) => setTimeout(r, 900));
      probe = await probePublicEndpoint(cfg.publicBaseUrl, Math.min(4000, Number(body.timeoutMs) || 3500));
    }

    const status = getStatus();
    return {
      status: 200,
      body: {
        ok: true,
        mode: "ssh-relay",
        keyPath: keypair.keyPath,
        keeperPath,
        publicBaseUrl: cfg.publicBaseUrl,
        probe,
        status,
        summary: probe.reachable
          ? `免 frpc 安全反向隧道已自动部署并公网探活通过（${cfg.publicBaseUrl}，延迟 ${probe.latencyMs}ms）。`
          : `服务器受限隧道账号与本机保活脚本均已部署启动，但公网探活暂未连通 ${cfg.publicBaseUrl}（${probe.error || "请检查云服务器安全组是否放行 TCP " + cfg.remotePort}）。`,
      },
    };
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
        const prevPublicBase = cfg.publicBaseUrl;
        const prevEnabled = cfg.enabled;
        try { cfg = normalizeFrpConfig(body, cfg); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        configGen += 1;
        if (prevPublicBase !== cfg.publicBaseUrl || (prevEnabled && !cfg.enabled)) {
          lastProbe = { checked: false, ok: false, reachable: false, e2eeVerified: false, latencyMs: 0, url: "", checkedAt: "", error: "" };
          lastReachable = { ...lastReachable, reachable: false };
          pairedHostVerified = { ...pairedHostVerified, verified: false };
        }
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
    regLocal("/api/exoskeleton/remote/frp/auto-deploy", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const r = await autoDeploySshRelay(body);
      sendJson(res, r.status, r.body);
    }),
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
    getStatus, getIngressPort: () => ingress.port, ensureIngressListening, startFrpc, stopFrpc, probePublicEndpoint, autoDeploySshRelay, recordPairedHostVerified,
    async dispose() { procState.disposed = true; stopFrpc(); await closeIngress(); while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
