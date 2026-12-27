/**
 * Zero-Friction Self-Hosted E2EE Swarm Relay Deployer (`daemon/swarm-deploy.mjs`).
 *
 * Designed around one core principle: apart from buying/unlocking a cloud server,
 * every single setup step (Node 24 portable runtime, embedded relay script without needing
 * GitHub access from the VPS, systemd auto-start, OS firewall, live public probe, and
 * automatic port-80 fallback when default security groups block custom ports) is automated.
 *
 * Pure Node ESM, zero external dependencies.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const RELAY_SCRIPT_PATH = resolve(MODULE_DIR, "..", "scripts", "swarm-relay-server.mjs");

const SAFE_HOST_RE = /^[a-zA-Z0-9._:\[\]-]{1,120}$/;
const SAFE_USER_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const SAFE_TOKEN_RE = /^[a-zA-Z0-9._-]{0,128}$/;
const DEFAULT_NODE_VERSION = "24.11.1";

function clampPort(v, fallback) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback;
}

export function normalizeHostInput(raw) {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) {
    try { s = new URL(s).hostname; } catch {}
  }
  s = s.replace(/\/+$/, "");
  if (!SAFE_HOST_RE.test(s)) throw new Error("服务器地址格式无效，请填写公网 IP 或域名");
  return s;
}

export function buildRelayBaseUrl(host, port) {
  const h = normalizeHostInput(host);
  const p = clampPort(port, 18960);
  const hostPart = h.includes(":") && !h.startsWith("[") ? `[${h}]` : h;
  if (p === 80) return `http://${hostPart}`;
  if (p === 443) return `https://${hostPart}`;
  return `http://${hostPart}:${p}`;
}

export function buildSwarmRelayInstallScript({
  port = 18960,
  adminToken = "",
  nodeVersion = DEFAULT_NODE_VERSION,
  dataDir = "/var/lib/exo-swarm-relay",
  relaySource = null,
} = {}) {
  const listenPort = clampPort(port, 18960);
  const cleanToken = String(adminToken || "").trim();
  if (!SAFE_TOKEN_RE.test(cleanToken)) {
    throw new Error("管理口令仅支持字母、数字、点、横杠或下划线（最多 128 位）");
  }
  const cleanNodeVer = String(nodeVersion || DEFAULT_NODE_VERSION).replace(/[^0-9.]/g, "") || DEFAULT_NODE_VERSION;
  const cleanDataDir = String(dataDir || "/var/lib/exo-swarm-relay").replace(/[^a-zA-Z0-9/_.-]/g, "") || "/var/lib/exo-swarm-relay";

  const srcText = typeof relaySource === "string" && relaySource.trim()
    ? relaySource
    : readFileSync(RELAY_SCRIPT_PATH, "utf8");
  const relayB64 = Buffer.from(srcText, "utf8").toString("base64");
  const adminArg = cleanToken ? ` --admin-token "${cleanToken}"` : "";

  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "# 外骨骼多人加密中继一键全自动装机脚本（零 GitHub 依赖、自带便携 Node 24、systemd 开机自启）",
    `RELAY_PORT="${listenPort}"`,
    `NODE_VER="${cleanNodeVer}"`,
    `DATA_DIR="${cleanDataDir}"`,
    'APP_DIR="/opt/exo-swarm-relay"',
    'NODE_DIR="/opt/exo-node"',
    "",
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "EXO_DEPLOY_ERR: 需要 root 权限（请用 root 登录或配置免密 sudo）" >&2',
    "  exit 1",
    "fi",
    "",
    'mkdir -p "$APP_DIR" "$DATA_DIR"',
    "",
    "# 1. 检查或自动安装便携版 Node 24（优先国内镜像，不覆盖系统原有 Node）",
    'NODE_BIN=""',
    'check_node24() {',
    '  local cand="$1"',
    '  if [ -x "$cand" ]; then',
    '    local maj; maj="$("$cand" -p "Number(process.versions.node.split(\'.\')[0])" 2>/dev/null || echo 0)"',
    '    if [ "${maj:-0}" -ge 24 ]; then NODE_BIN="$cand"; return 0; fi',
    "  fi",
    "  return 1",
    "}",
    'check_node24 "$NODE_DIR/bin/node" || check_node24 "$(command -v node 2>/dev/null || true)" || true',
    'if [ -z "$NODE_BIN" ]; then',
    '  case "$(uname -m)" in',
    '    x86_64|amd64) NARCH="x64" ;;',
    '    aarch64|arm64) NARCH="arm64" ;;',
    '    *) echo "EXO_DEPLOY_ERR: 不支持的 CPU 架构 $(uname -m)" >&2; exit 1 ;;',
    "  esac",
    '  PKG="node-v${NODE_VER}-linux-${NARCH}"',
    '  TMP_N="$(mktemp -d)"',
    '  trap \'rm -rf "$TMP_N"\' EXIT',
    '  DL_OK=0',
    '  for BASE in "https://npmmirror.com/mirrors/node" "https://nodejs.org/dist"; do',
    '    URL="${BASE}/v${NODE_VER}/${PKG}.tar.xz"',
    '    echo "[1/4] 正在拉取便携 Node v${NODE_VER} (${NARCH})..."',
    '    if command -v curl >/dev/null 2>&1; then',
    '      if curl -fL --retry 2 --connect-timeout 15 --max-time 120 -o "$TMP_N/node.tar.xz" "$URL"; then DL_OK=1; break; fi',
    '    elif command -v wget >/dev/null 2>&1; then',
    '      if wget -T 15 -t 2 -O "$TMP_N/node.tar.xz" "$URL"; then DL_OK=1; break; fi',
    "    fi",
    "  done",
    '  if [ "$DL_OK" -ne 1 ]; then echo "EXO_DEPLOY_ERR: 无法下载 Node 24 运行环境，请检查服务器外网连通性" >&2; exit 1; fi',
    '  rm -rf "$NODE_DIR" && mkdir -p "$NODE_DIR"',
    '  tar -xJf "$TMP_N/node.tar.xz" -C "$TMP_N"',
    '  cp -a "$TMP_N/${PKG}/." "$NODE_DIR/"',
    '  NODE_BIN="$NODE_DIR/bin/node"',
    "fi",
    "",
    "# 2. 写入内嵌的零依赖加密中继程序（完全不依赖服务器访问 GitHub）",
    'echo "[2/4] 正在写入加密中继服务端..."',
    `cat > "$APP_DIR/swarm-relay.b64" <<'EOF_RELAY_B64'`,
    relayB64,
    "EOF_RELAY_B64",
    'base64 -d "$APP_DIR/swarm-relay.b64" > "$APP_DIR/swarm-relay-server.mjs"',
    'rm -f "$APP_DIR/swarm-relay.b64"',
    'chmod 755 "$APP_DIR/swarm-relay-server.mjs"',
    "",
    "# 3. 注册 systemd 开机自启（无 systemd 环境自动回退后台常驻）",
    'echo "[3/4] 正在启动并设为开机自启..."',
    'if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then',
    "  cat > /etc/systemd/system/exo-swarm-relay.service <<EOF_SVC",
    "[Unit]",
    "Description=Exoskeleton E2EE Multi-Person Swarm Relay",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    "WorkingDirectory=/opt/exo-swarm-relay",
    `ExecStart=\${NODE_BIN} /opt/exo-swarm-relay/swarm-relay-server.mjs --host 0.0.0.0 --port \${RELAY_PORT} --data \${DATA_DIR}${adminArg}`,
    "Restart=always",
    "RestartSec=2",
    "LimitNOFILE=65535",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "EOF_SVC",
    "  systemctl daemon-reload",
    "  systemctl enable --now exo-swarm-relay.service",
    "  systemctl restart exo-swarm-relay.service",
    "else",
    '  pkill -f "/opt/exo-swarm-relay/swarm-relay-server.mjs" 2>/dev/null || true',
    `  nohup "\$NODE_BIN" /opt/exo-swarm-relay/swarm-relay-server.mjs --host 0.0.0.0 --port "\$RELAY_PORT" --data "\$DATA_DIR"${adminArg} >/var/log/exo-swarm-relay.log 2>&1 &`,
    "fi",
    "",
    "# 4. 顺手放行系统防火墙（ufw / firewalld），并做本机自检与 80 端口占用检测",
    'if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then ufw allow "${RELAY_PORT}/tcp" >/dev/null 2>&1 || true; fi',
    'if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --permanent --add-port="${RELAY_PORT}/tcp" >/dev/null 2>&1 || true; firewall-cmd --reload >/dev/null 2>&1 || true; fi',
    "",
    "LOCAL_OK=0",
    "for _ in 1 2 3 4 5 6 7 8 9 10; do",
    '  if "$NODE_BIN" -e "fetch(\'http://127.0.0.1:\'+process.argv[1]+\'/health\').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$RELAY_PORT"; then LOCAL_OK=1; break; fi',
    "  sleep 0.5",
    "done",
    'PORT80_FREE="$("$NODE_BIN" -e "const net=require(\'node:net\');const s=net.createServer();s.once(\'error\',()=>{console.log(\'false\');});s.listen(80,\'0.0.0.0\',()=>{s.close(()=>console.log(\'true\'));});" 2>/dev/null || echo false)"',
    'if [ "$PORT80_FREE" != "true" ]; then PORT80_FREE="false"; fi',
    'if [ "$LOCAL_OK" -ne 1 ]; then',
    '  echo "EXO_DEPLOY_ERR: 远端中继启动失败，请检查端口 ${RELAY_PORT} 是否已被其他程序占用" >&2',
    "  exit 1",
    "fi",
    'echo "[4/4] 远端加密中继启动并自检通过。"',
    'printf \'EXO_DEPLOY_RESULT {"ok":true,"port":%s,"port80Free":%s}\\n\' "${RELAY_PORT}" "${PORT80_FREE}"',
    "",
  ].join("\n");
}

export async function probeSwarmRelayPublic(relayUrl, { timeoutMs = 4500, fetchFn = globalThis.fetch } = {}) {
  const base = String(relayUrl || "").trim().replace(/\/+$/, "");
  if (!base) return { ok: false, reachable: false, latencyMs: 0, error: "缺少中继地址" };
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(800, Math.min(15_000, Number(timeoutMs) || 4500)));
  timer.unref?.();
  try {
    const res = await fetchFn(`${base}/health`, { method: "GET", signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    const ok = res.status === 200 && data?.ok === true && data?.service === "exo-swarm-relay";
    return {
      ok,
      reachable: ok,
      status: res.status,
      latencyMs: Date.now() - started,
      error: ok ? "" : `公网返回 HTTP ${res.status}（不是外骨骼加密中继服务）`,
    };
  } catch (err) {
    return {
      ok: false,
      reachable: false,
      latencyMs: Date.now() - started,
      error: err?.name === "AbortError" ? "公网连接超时（常见原因：云厂商安全组尚未放行对应端口）" : (err instanceof Error ? err.message : String(err)),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function resolveSshBinary() {
  if (process.platform === "win32") {
    const winSsh = "C:\\Windows\\System32\\OpenSSH\\ssh.exe";
    if (existsSync(winSsh)) return winSsh;
  }
  return "ssh";
}

function sanitizeSecret(text, secret) {
  const raw = String(text || "");
  if (!secret || typeof secret !== "string") return raw;
  return raw.split(secret).join("[REDACTED]");
}

function createTempAskPass(password) {
  const dir = mkdtempSync(join(tmpdir(), "exo-askpass-"));
  const secretFile = join(dir, "secret.txt");
  const readerScript = join(dir, "askpass.mjs");
  writeFileSync(secretFile, String(password), { encoding: "utf8", mode: 0o600 });
  try { chmodSync(secretFile, 0o600); } catch {}
  writeFileSync(
    readerScript,
    [
      'import { readFileSync } from "node:fs";',
      'import { dirname, join } from "node:path";',
      'import { fileURLToPath } from "node:url";',
      'const p = join(dirname(fileURLToPath(import.meta.url)), "secret.txt");',
      'process.stdout.write(readFileSync(p, "utf8") + "\\n");',
    ].join("\n"),
    { encoding: "utf8", mode: 0o600 },
  );
  const isWin = process.platform === "win32";
  const wrapperPath = join(dir, isWin ? "askpass.cmd" : "askpass.sh");
  if (isWin) {
    writeFileSync(
      wrapperPath,
      `@echo off\r\n"${process.execPath}" "${readerScript}"\r\n`,
      { encoding: "utf8" },
    );
  } else {
    const shQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
    writeFileSync(
      wrapperPath,
      `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(readerScript)}\n`,
      { encoding: "utf8", mode: 0o700 },
    );
    try { chmodSync(wrapperPath, 0o700); } catch {}
  }
  return { dir, secretFile, readerScript, wrapperPath };
}

function shredAndRemoveAskPass(handle) {
  if (!handle) return;
  try {
    if (handle.secretFile && existsSync(handle.secretFile)) {
      const len = Math.max(64, readFileSync(handle.secretFile).length);
      writeFileSync(handle.secretFile, randomBytes(len));
      writeFileSync(handle.secretFile, Buffer.alloc(len, 0));
    }
  } catch {}
  try {
    rmSync(handle.dir, { recursive: true, force: true });
  } catch {}
}

async function runSshScript({ sshBin, host, user, sshPort, keyPath, password = "", script, timeoutMs, spawnFn }) {
  const cleanPassword = typeof password === "string" && password.length > 0 ? password : "";
  const useAskPass = Boolean(cleanPassword && !keyPath);
  let askpass = null;
  try {
    if (useAskPass) {
      askpass = createTempAskPass(cleanPassword);
    }
    return await new Promise((resolveRun, rejectRun) => {
      const args = useAskPass
        ? [
            "-o", "BatchMode=no",
            "-o", "NumberOfPasswordPrompts=1",
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=15",
            "-p", String(sshPort),
          ]
        : [
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=15",
            "-p", String(sshPort),
          ];
      if (keyPath) args.push("-i", keyPath);
      args.push(`${user}@${host}`, "bash -s");

      const spawnOpts = {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        ...(useAskPass
          ? {
              env: {
                ...process.env,
                SSH_ASKPASS: askpass.wrapperPath,
                SSH_ASKPASS_REQUIRE: "force",
                DISPLAY: process.env.DISPLAY || "exo:0",
              },
            }
          : {}),
      };

      const child = spawnFn(sshBin, args, spawnOpts);
      let stdout = "";
      let stderr = "";
      let done = false;
      const finish = (err, val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) rejectRun(err);
        else resolveRun(val);
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        finish(new Error(`SSH 部署超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请确认服务器网络正常`));
      }, timeoutMs);
      timer.unref?.();

      child.stdout?.on("data", (c) => {
        stdout = sanitizeSecret((stdout + String(c)).slice(-12_000), cleanPassword);
      });
      child.stderr?.on("data", (c) => {
        stderr = sanitizeSecret((stderr + String(c)).slice(-8000), cleanPassword);
      });
      child.once("error", (err) => finish(new Error(`无法启动本机 SSH 客户端：${sanitizeSecret(err.message, cleanPassword)}`)));
      child.once("close", (code) => {
        if (code === 0) {
          finish(null, { stdout, stderr });
        } else {
          const cleanErr = sanitizeSecret(stderr.trim() || stdout.trim() || `SSH 退出码 ${code}`, cleanPassword);
          if (/permission denied|publickey|password|authentication|too many authentication failures/i.test(cleanErr)) {
            const hint = useAskPass
              ? "SSH 密码认证未通过：请核对用户名与密码（或确认服务器允许密码登录），也可以点「复制离线装机脚本」粘贴到云厂商网页终端一键运行。"
              : keyPath
                ? "SSH 私钥认证未通过：请核对私钥路径与用户名，或改填登录密码，也可以点「复制离线装机脚本」粘贴到云厂商网页终端一键运行。"
                : "SSH 登录认证未通过：未检测到免密私钥。请填写服务器登录密码或私钥路径重试，或者直接点「复制离线装机脚本」粘贴到云厂商网页终端一键运行。";
            const authErr = new Error(hint);
            authErr.needsPasswordOrWebTerminal = true;
            authErr.code = "SSH_AUTH_FAILED";
            finish(authErr);
            return;
          }
          finish(new Error(cleanErr.slice(-500)));
        }
      });
      child.stdin?.end(script, "utf8");
    });
  } finally {
    shredAndRemoveAskPass(askpass);
  }
}

export function parseRemoteResult(stdout) {
  const m = String(stdout || "").match(/EXO_DEPLOY_RESULT\s+(\{[^\r\n]+\})/);
  if (!m) return { ok: true, port80Free: false };
  try { return JSON.parse(m[1]); } catch { return { ok: true, port80Free: false }; }
}

export async function deploySwarmRelayOverSsh({
  host,
  user = "root",
  sshPort = 22,
  keyPath = "",
  password = "",
  relayPort = 18960,
  adminToken = "",
  fallbackPort80 = true,
  timeoutMs = 180_000,
  spawnFn = spawn,
  fetchFn = globalThis.fetch,
  sshBin = resolveSshBinary(),
  relaySource = null,
} = {}) {
  const cleanHost = normalizeHostInput(host);
  if (!cleanHost) throw new Error("请填写服务器公网 IP 或域名");
  const cleanUser = String(user || "root").trim();
  if (!SAFE_USER_RE.test(cleanUser)) throw new Error("SSH 用户名格式无效");
  const cleanSshPort = clampPort(sshPort, 22);
  let targetPort = clampPort(relayPort, 18960);
  const cleanKeyPath = typeof keyPath === "string" ? keyPath.trim() : "";
  const cleanPassword = typeof password === "string" && password.length > 0 ? password : "";
  if (cleanKeyPath && !existsSync(cleanKeyPath)) {
    throw new Error(`未找到指定的 SSH 私钥文件：${cleanKeyPath}`);
  }

  const firstScript = buildSwarmRelayInstallScript({ port: targetPort, adminToken, relaySource });
  const firstRun = await runSshScript({
    sshBin,
    host: cleanHost,
    user: cleanUser,
    sshPort: cleanSshPort,
    keyPath: cleanKeyPath,
    password: cleanPassword,
    script: firstScript,
    timeoutMs,
    spawnFn,
  });
  const remoteInfo = parseRemoteResult(firstRun.stdout);
  let relayUrl = buildRelayBaseUrl(cleanHost, targetPort);
  let probe = await probeSwarmRelayPublic(relayUrl, { fetchFn });

  let switchedToPort80 = false;
  if (!probe.ok && fallbackPort80 && targetPort !== 80 && remoteInfo.port80Free === true) {
    // Cloud providers often allow port 80 by default even when custom ports are blocked in security groups.
    const port80Script = buildSwarmRelayInstallScript({ port: 80, adminToken, relaySource });
    await runSshScript({
      sshBin,
      host: cleanHost,
      user: cleanUser,
      sshPort: cleanSshPort,
      keyPath: cleanKeyPath,
      password: cleanPassword,
      script: port80Script,
      timeoutMs,
      spawnFn,
    });
    const url80 = buildRelayBaseUrl(cleanHost, 80);
    const probe80 = await probeSwarmRelayPublic(url80, { fetchFn });
    if (probe80.ok) {
      targetPort = 80;
      relayUrl = url80;
      probe = probe80;
      switchedToPort80 = true;
    }
  }

  return {
    ok: true,
    host: cleanHost,
    port: targetPort,
    relayUrl,
    switchedToPort80,
    publicReachable: probe.ok,
    latencyMs: probe.latencyMs,
    needsFirewallPort: probe.ok ? null : targetPort,
    summary: probe.ok
      ? `加密中继已自动装好并设为开机自启，公网探活通过（${relayUrl}，延迟 ${probe.latencyMs}ms）${switchedToPort80 ? "（检测到原端口被安全组拦住，已自动切至默认放行的 80 端口）" : ""}。`
      : `加密中继已在服务器装好并设为开机自启，但公网访问 ${relayUrl} 被拦住（${probe.error}）。只需在云厂商安全组放行 TCP ${targetPort} 端口即可立即可用。`,
  };
}
