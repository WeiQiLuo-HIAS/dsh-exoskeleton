/**
 * E2EE tunnel gateway (`exo-e2ee-v1`), pair URI (`exo://pair`), LAN/hotspot UDP discovery (`:8956`),
 * optional Cloudflare quick tunnel, and 426 plaintext remote guard (`daemon/remote-tunnel.mjs`).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  atomicWriteJson,
  buildCleanTunnelEnv,
  computeKeyId,
  createSleepGuard,
  decodePairUri,
  decryptE2eeEnvelope,
  encodePairUri,
  encryptE2eeEnvelope,
  findCloudflaredBinary,
  headerValue,
  isLoopbackAddr,
  isPrivateOrLoopback,
  matchInterfaceIpForPeer,
  resolveOrCreateTunnelState,
  scanInterfaceEndpoints,
} from "./e2ee-codec.mjs";

export { computeKeyId, encryptE2eeEnvelope, decryptE2eeEnvelope, encodePairUri, decodePairUri };

const E2EE_ENC_HEADER = "aes-256-gcm-v1";
const E2EE_ENVELOPE_MAX_BYTES = 20 * 1024 * 1024; // 20 MiB outer envelope (accommodates 10 MiB raw attachments -> base64 -> GCM)
const REPLAY_WINDOW_MS = 300_000;
const NONCE_TTL_MS = 600_000;
const MAX_NONCE_CACHE = 4096;
const DEFAULT_SLEEP_IDLE_MS = 120_000;
const DEFAULT_DISCOVERY_PORT = 8956;
const E2EE_426_ERROR = "远程访问必须使用端到端加密通道（exo-e2ee-v1）";
const E2EE_426_HINT = "这是外骨骼公网加密安全门卫，不支持浏览器明文直接打开。请在电脑端外骨骼点击「手机配对」，把配对链接或 6 位连接码粘贴到手机 ShellMind App 中使用。";
const CF_INSTALL_HINT = "winget install Cloudflare.cloudflared";
const CF_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

const E2EE_ALLOWED_EXACT = new Set([
  "/api/exoskeleton/v1/e2ee/ping",
  "/api/exoskeleton/e2ee/stream/status",
  "/api/exoskeleton/remote/status",
  "/api/exoskeleton/mobile/status",
  "/api/exoskeleton/mobile/chat",
  "/api/exoskeleton/mobile/room",
  "/api/exoskeleton/thought",
  "/api/exoskeleton/mobile/update",
  "/api/exoskeleton/mobile/material",
  "/api/exoskeleton/mobile/session-media",
  "/api/exoskeleton/mobile/approve",
  "/api/exoskeleton/mobile/hosts",
  "/api/exoskeleton/mobile/sessions",
  "/api/exoskeleton/mobile/sessions/create",
  "/api/exoskeleton/mobile/sessions/overview",
  "/api/exoskeleton/mobile/delegate-session",
  "/api/exoskeleton/room/timeline-v2",
  "/api/exoskeleton/room/catchup",
  "/api/exoskeleton/mobile/relay/pull",
  "/api/exoskeleton/mobile/relay/ack",
  "/api/exoskeleton/mobile/relay/result",
  "/api/exoskeleton/mobile/relay/status",
  "/api/exoskeleton/mobile/usb-ignite",
  "/api/exoskeleton/mobile/files/recent",
  "/api/exoskeleton/mobile/files/download",
  "/api/exoskeleton/mobile/previews",
  "/api/exoskeleton/project-room/upload",
  "/api/exoskeleton/workspaces/overview",
  "/api/exoskeleton/project/resume",
  "/api/exoskeleton/questions/snooze",
  "/api/exoskeleton/handoff/pack",
  "/api/exoskeleton/handoff/ready",
  "/api/exoskeleton/handoff/ack-ready",
  "/api/exoskeleton/surface/state",
  "/api/exoskeleton/sessions",
  "/api/exoskeleton/sessions/send",
  "/api/exoskeleton/sessions/status",
  "/api/exoskeleton/sessions/delivery",
  "/api/exoskeleton/sessions/ack",
  "/api/exoskeleton/bus/handoff",
  "/api/exoskeleton/memory/search",
  "/api/exoskeleton/memory/read",
  "/api/exoskeleton/memory/cards",
  "/api/exoskeleton/memory/propose",
  "/api/exoskeleton/memory/mark-stale",
  "/api/exoskeleton/safety/status",
  "/api/exoskeleton/safety/stop",
  "/api/exoskeleton/safety/resume",
  "/api/workbench-v2/state",
  "/api/workbench-v2/capabilities",
]);
const E2EE_ALLOWED_PREFIXES = [
  "/api/workbench-v2/mobile/",
  "/api/exoskeleton/project-room/upload/",
];

export function isAllowedE2eeInnerPath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.startsWith("/") || rawPath.startsWith("//")) return null;
  if (/[\0\r\n\\]|%2e|%2f|%5c/i.test(rawPath) || rawPath.includes("..")) return null;
  let parsed;
  try { parsed = new URL(rawPath, "http://127.0.0.1"); } catch { return null; }
  if (parsed.origin !== "http://127.0.0.1") return null;
  const p = parsed.pathname;
  const ok = E2EE_ALLOWED_EXACT.has(p) || E2EE_ALLOWED_PREFIXES.some((pre) => p.startsWith(pre));
  return ok ? `${p}${parsed.search}` : null;
}

export function mountRemoteTunnelRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountRemoteTunnelRoutes requires WebServer.register()");
  }
  const checkLocalAccess = typeof opts.checkLocalAccess === "function" ? opts.checkLocalAccess : () => ({ ok: true, status: 200, error: "" });
  const verifyBearerToken = typeof opts.verifyBearerToken === "function" ? opts.verifyBearerToken : () => false;
  const getRemoteToken = typeof opts.getRemoteToken === "function" ? opts.getRemoteToken : () => "";
  const getPort = typeof opts.getPort === "function" ? opts.getPort : () => 0;
  const getCompanionPort = typeof opts.getCompanionPort === "function" ? opts.getCompanionPort : () => 0;
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : () => null;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const netIfFn = typeof opts.networkInterfacesFn === "function" ? opts.networkInterfacesFn : networkInterfaces;
  const findCfFn = typeof opts.findCloudflaredFn === "function" ? opts.findCloudflaredFn : findCloudflaredBinary;
  const spawnFn = typeof opts.spawnFn === "function" ? opts.spawnFn : spawn;
  const onE2eeVerified = typeof opts.onE2eeVerified === "function" ? opts.onE2eeVerified : null;
  const hostName = (typeof opts.hostName === "string" && opts.hostName.trim() ? opts.hostName.trim() : hostname()).slice(0, 64) || "Exoskeleton-PC";
  const statePath = typeof opts.exoHome === "string" && opts.exoHome.trim() ? join(opts.exoHome.trim(), "remote-tunnel.json") : "";
  const { sendJson, readJsonBody } = opts;

  const keyState = resolveOrCreateTunnelState(statePath, hostName);
  const usedNonces = new Map();
  const sleepGuard = createSleepGuard({ idleReleaseMs: opts.sleepIdleMs || DEFAULT_SLEEP_IDLE_MS, driver: opts.sleepGuardDriver });
  const cf = { proc: null, running: false, publicUrl: "", error: "" };
  const udp = { socket: null, port: 0 };
  let frpPublicUrl = "";
  let unifiedRelayPublicUrl = "";

  function setFrpPublicUrl(rawUrl) {
    const clean = typeof rawUrl === "string" ? rawUrl.trim().replace(/\/+$/, "") : "";
    if (!clean) { frpPublicUrl = ""; return frpPublicUrl; }
    try {
      const u = new URL(clean);
      if (u.protocol === "http:" || u.protocol === "https:") {
        const basePath = u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/+$/, "") : "";
        frpPublicUrl = `${u.origin}${basePath}`;
        return frpPublicUrl;
      }
    } catch {}
    return frpPublicUrl;
  }

  function setUnifiedRelayPublicUrl(rawUrl) {
    const clean = typeof rawUrl === "string" ? rawUrl.trim().replace(/\/+$/, "") : "";
    if (!clean) { unifiedRelayPublicUrl = ""; return unifiedRelayPublicUrl; }
    try {
      const u = new URL(clean);
      if (u.protocol === "http:" || u.protocol === "https:") {
        unifiedRelayPublicUrl = u.toString().replace(/\/+$/, "");
        return unifiedRelayPublicUrl;
      }
    } catch {}
    return unifiedRelayPublicUrl;
  }

  const persistState = () => {
    if (!statePath) return;
    atomicWriteJson(statePath, {
      version: 1, hostId: keyState.hostId, e2eeKey: keyState.e2eeKey,
      keyId: keyState.keyId, customRemoteUrl: keyState.customRemoteUrl, updatedAt: new Date().toISOString(),
    });
  };

  function resolvePorts() {
    let snap = null;
    try { snap = getStateSnapshot(); } catch {}
    const mc = snap?.mobileCompanion && typeof snap.mobileCompanion === "object" ? snap.mobileCompanion : {};
    const daemonPort = Number(getPort() || 0);
    const explicitCompanion = Number(getCompanionPort() || 0);
    const snapCompanion = mc.lanListening && typeof mc.lanPort === "number" && mc.lanPort > 0 ? mc.lanPort : 0;
    const companionPort = explicitCompanion > 0 ? explicitCompanion : snapCompanion;
    const hasCompanionPort = companionPort > 0;
    return { mc, lanPort: hasCompanionPort ? companionPort : 0, daemonPort, hasCompanionPort };
  }

  function scanUrls() {
    const { mc, lanPort, daemonPort, hasCompanionPort } = resolvePorts();
    const mcCandidates = hasCompanionPort ? mc.candidateUrls : [];
    const scanned = hasCompanionPort
      ? scanInterfaceEndpoints(netIfFn, lanPort, mcCandidates)
      : { lanUrls: [], tailscaleUrls: [], ipv6Urls: [] };
    const remoteUrls = [...new Set([unifiedRelayPublicUrl, frpPublicUrl, cf.publicUrl, keyState.customRemoteUrl, ...scanned.tailscaleUrls, ...scanned.ipv6Urls].filter(Boolean))];
    const usbPort = daemonPort > 0 ? daemonPort : lanPort;
    const usbUrl = usbPort > 0 ? `http://127.0.0.1:${usbPort}` : "";
    return { ...scanned, usbUrl, remoteUrls };
  }

  // LAN / Personal Hotspot zero-latency UDP discovery responder (never returns token or e2eeKey)
  const reqDiscPort = opts.discoveryPort === undefined ? DEFAULT_DISCOVERY_PORT : opts.discoveryPort;
  if (typeof reqDiscPort === "number" && Number.isInteger(reqDiscPort) && reqDiscPort >= 0) {
    try {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      sock.on("error", () => { try { sock.close(); } catch {} if (udp.socket === sock) { udp.socket = null; udp.port = 0; } });
      sock.on("message", (msg, rinfo) => {
        if (!isPrivateOrLoopback(rinfo?.address)) return;
        let p;
        try { p = JSON.parse(msg.toString("utf8")); } catch { return; }
        if (!p || p.type !== "exo_discover" || p.v !== 1) return;
        const { lanPort, hasCompanionPort } = resolvePorts();
        const u = scanUrls();
        const matchedIp = hasCompanionPort ? matchInterfaceIpForPeer(rinfo.address, netIfFn) : "";
        const lanUrls = hasCompanionPort
          ? [...new Set([...(matchedIp && lanPort > 0 ? [`http://${matchedIp}:${lanPort}`] : []), ...u.lanUrls])]
          : [];
        const ack = Buffer.from(JSON.stringify({
          type: "exo_discover_ack", v: 1, nonce: typeof p.nonce === "string" ? p.nonce : "",
          hostId: keyState.hostId, hostName, port: hasCompanionPort ? lanPort : 0, lanUrls, usbUrl: u.usbUrl,
          e2eeEnabled: true, keyId: keyState.keyId, pairRequired: true,
        }), "utf8");
        try { sock.send(ack, rinfo.port, rinfo.address); } catch {}
      });
      sock.bind(reqDiscPort, "0.0.0.0", () => {
        udp.socket = sock;
        try { udp.port = sock.address().port; } catch { udp.port = reqDiscPort; }
        sock.unref?.();
      });
    } catch {}
  }

  async function dispatchInternal(method, path, body, authHeader = "", isRemoteE2ee = false) {
    let status = 200;
    const chunks = [];
    const synReq = {
      method, url: path,
      // Server-side provenance, never inferred from a client-supplied HTTP header.
      exoAuthenticatedEnvelope: isRemoteE2ee === true,
      headers: {
        host: "127.0.0.1",
        "content-type": "application/json",
        ...(authHeader ? { authorization: authHeader } : {}),
        ...(isRemoteE2ee ? { "x-exo-via": "remote-e2ee", "x-exo-remote-authenticated": "1" } : {}),
      },
      socket: { remoteAddress: "127.0.0.1" },
      ...(body !== undefined ? { body } : {}),
    };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8")); },
      end(chunk) { if (chunk !== undefined) this.write(chunk); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  function getRemoteStatus() {
    const u = scanUrls();
    return {
      ok: true, hostId: keyState.hostId, hostName, ...u, discoveryPort: udp.port,
      cloudflare: { installed: Boolean(findCfFn()), running: cf.running, publicUrl: cf.publicUrl, error: cf.error },
      frpPublicUrl,
      ...(unifiedRelayPublicUrl ? { unifiedRelayPublicUrl } : {}),
      customRemoteUrl: keyState.customRemoteUrl, sleepGuard: sleepGuard.status(),
      e2ee: { enabled: true, keyId: keyState.keyId },
    };
  }

  async function buildPairBundle(authHeader = "") {
    const u = scanUrls();
    const { hasCompanionPort } = resolvePorts();
    const pass = (await dispatchInternal("GET", "/api/workbench-v2/mobile/precomputed-pass", undefined, authHeader)).data || {};
    const fallbackPassLan = hasCompanionPort && typeof pass.lanUrl === "string" && pass.lanUrl.trim() ? [pass.lanUrl.trim()] : [];
    const lanUrls = hasCompanionPort ? (u.lanUrls.length > 0 ? u.lanUrls : fallbackPassLan) : [];
    const payload = {
      v: 1, hostId: keyState.hostId, hostName, lanUrls, usbUrl: u.usbUrl, remoteUrls: u.remoteUrls,
      token: getRemoteToken(), e2eeKey: keyState.e2eeKey, keyId: keyState.keyId, pairCode: String(pass.precomputedPairCode || ""),
    };
    return { pairUri: encodePairUri(payload), payload, pass };
  }

  function stopCloudflare() {
    const proc = cf.proc;
    cf.proc = null; cf.running = false; cf.publicUrl = ""; cf.error = "";
    if (proc) { try { proc.kill(); } catch {} }
  }

  async function startCloudflare() {
    const bin = findCfFn();
    if (!bin) return { status: 200, body: { ok: false, installed: false, running: false, publicUrl: "", installHint: CF_INSTALL_HINT, error: "本机尚未安装 cloudflared，请先安装后再开启免费加密隧道。" } };
    if (cf.running && cf.publicUrl) return { status: 200, body: { ok: true, installed: true, running: true, publicUrl: cf.publicUrl } };
    stopCloudflare();
    const port = resolvePorts().daemonPort;
    if (!port) return { status: 400, body: { ok: false, installed: true, running: false, error: "本地中枢端口尚未就绪。" } };
    return new Promise((done) => {
      let settled = false, errBuf = "";
      const finish = (res) => { if (settled) return; settled = true; clearTimeout(timer); done(res); };
      const proc = spawnFn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: buildCleanTunnelEnv(process.env),
      });
      cf.proc = proc; cf.running = true; cf.error = "";
      const onChunk = (c) => {
        const txt = String(c); errBuf = (errBuf + txt).slice(-1200);
        const m = CF_URL_RE.exec(txt);
        if (m) { cf.publicUrl = m[0]; finish({ status: 200, body: { ok: true, installed: true, running: true, publicUrl: cf.publicUrl } }); }
      };
      proc.stderr?.on("data", onChunk);
      proc.stdout?.on("data", onChunk);
      proc.once("error", (e) => { if (cf.proc === proc) { stopCloudflare(); cf.error = e.message; } finish({ status: 200, body: { ok: false, installed: true, running: false, error: e.message } }); });
      proc.once("exit", () => {
        if (cf.proc !== proc) return;
        const prevUrl = cf.publicUrl;
        cf.proc = null; cf.running = false; cf.publicUrl = "";
        cf.error = "cloudflared 已退出";
        if (!prevUrl) { finish({ status: 200, body: { ok: false, installed: true, running: false, error: errBuf.trim() || "cloudflared 启动后提前退出" } }); }
      });
      const timer = setTimeout(() => { stopCloudflare(); cf.error = "等待加密隧道分配公网地址超时"; finish({ status: 200, body: { ok: false, installed: true, running: false, error: cf.error } }); }, 15_000);
      timer.unref?.();
    });
  }

  function checkLocalOrBearer(req) {
    const auth = headerValue(req, "authorization");
    if (/^Bearer\s+/i.test(auth)) return verifyBearerToken(auth.replace(/^Bearer\s+/i, "").trim()) ? { ok: true, status: 200, error: "" } : { ok: false, status: 401, error: "访问密钥无效" };
    return checkLocalAccess(req);
  }

  const disposers = [
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/v1/e2ee", auth: "anonymous",
      handler: async (req, res) => {
        if ((req.method || "GET").toUpperCase() !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
        const auth = headerValue(req, "authorization");
        if (!/^Bearer\s+/i.test(auth) || !verifyBearerToken(auth.replace(/^Bearer\s+/i, "").trim())) { sendJson(res, 401, { ok: false, error: "访问密钥无效" }); return; }
        if (headerValue(req, "x-exo-enc").toLowerCase() !== E2EE_ENC_HEADER) { sendJson(res, 400, { ok: false, error: "缺少或不支持 X-Exo-Enc 请求头" }); return; }
        if (headerValue(req, "x-exo-key-id") !== keyState.keyId) { sendJson(res, 401, { ok: false, error: "加密密钥标识不匹配，请重新扫码配对" }); return; }
        let env; try { env = await readJsonBody(req, E2EE_ENVELOPE_MAX_BYTES); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        const now = nowFn();
        for (const [k, t] of usedNonces) if (now - t > NONCE_TTL_MS) usedNonces.delete(k);
        const nonce = typeof env.nonce === "string" ? env.nonce.trim() : "";
        if (typeof env.ts !== "number" || !Number.isFinite(env.ts) || Math.abs(now - env.ts) > REPLAY_WINDOW_MS) { sendJson(res, 400, { ok: false, error: "请求时间戳超出允许范围（±5 分钟）" }); return; }
        if (!nonce || usedNonces.has(nonce)) { sendJson(res, nonce ? 409 : 400, { ok: false, error: nonce ? "重放请求已被拒绝" : "nonce 不能为空" }); return; }
        let inner; try { inner = decryptE2eeEnvelope({ keyBuf: keyState.keyBuf, keyId: keyState.keyId, envelope: env }); } catch { sendJson(res, 400, { ok: false, error: "端到端密文校验失败" }); return; }
        usedNonces.set(nonce, now);
        if (usedNonces.size > MAX_NONCE_CACHE) usedNonces.delete(usedNonces.keys().next().value);
        sleepGuard.touch();
        try {
          onE2eeVerified?.({
            via: headerValue(req, "x-exo-via") || "e2ee",
            keyId: keyState.keyId,
            verifiedAt: new Date(now).toISOString(),
          });
        } catch {}
        const m = String(inner.method || "GET").toUpperCase();
        const safePath = (m === "GET" || m === "POST") ? isAllowedE2eeInnerPath(inner.path) : null;
        const result = safePath ? await dispatchInternal(m, safePath, m === "POST" ? inner.body : undefined, auth, true) : { status: 403, data: { ok: false, error: "该接口未开放远程加密派发" } };
        const respEnv = encryptE2eeEnvelope({ keyBuf: keyState.keyBuf, keyId: keyState.keyId, plaintextObj: result, ts: nowFn(), nonce, isResponse: true });
        res.setHeader?.("x-exo-enc", E2EE_ENC_HEADER);
        res.setHeader?.("x-exo-key-id", keyState.keyId);
        sendJson(res, 200, respEnv);
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/remote/status", auth: "anonymous",
      handler: (req, res) => {
        const g = checkLocalOrBearer(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        sendJson(res, 200, getRemoteStatus());
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/remote/tunnel", auth: "anonymous",
      handler: async (req, res) => {
        const g = checkLocalAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
        let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        const action = String(body.action || "").trim().toLowerCase();
        if (action === "start_cloudflare") { const r = await startCloudflare(); sendJson(res, r.status, { ...r.body, remote: getRemoteStatus() }); return; }
        if (action === "stop_cloudflare") { stopCloudflare(); sendJson(res, 200, { ok: true, running: false, remote: getRemoteStatus() }); return; }
        if (action === "set_custom_url") {
          const raw = String(body.url || "").trim();
          if (raw) { try { const u = new URL(raw); if (u.protocol !== "https:") throw new Error(); keyState.customRemoteUrl = u.toString().replace(/\/+$/, ""); } catch { sendJson(res, 400, { ok: false, error: "自定义远程地址必须是 https:// 开头" }); return; } }
          else keyState.customRemoteUrl = "";
          persistState();
          sendJson(res, 200, { ok: true, customRemoteUrl: keyState.customRemoteUrl, remote: getRemoteStatus() });
          return;
        }
        sendJson(res, 400, { ok: false, error: `不支持的隧道动作：${action || "(空)"}` });
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/workbench-v2/mobile/pair-uri", auth: "anonymous",
      handler: async (req, res) => {
        const g = checkLocalOrBearer(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        const { pairUri, payload, pass } = await buildPairBundle(headerValue(req, "authorization"));
        sendJson(res, 200, { ok: true, pairUri, payload, expiresAt: pass.precomputedExpiresAt || "", ...payload });
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/workbench-v2/mobile/bootstrap-bundle", auth: "anonymous",
      handler: async (req, res) => {
        const g = checkLocalOrBearer(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        const { pairUri, payload, pass } = await buildPairBundle(headerValue(req, "authorization"));
        const bundle = {
          hostId: payload.hostId, hostName: payload.hostName, lanUrl: payload.lanUrls[0] || "", lanUrls: payload.lanUrls,
          usbUrl: payload.usbUrl, remoteUrls: payload.remoteUrls, apiToken: payload.token, remoteWebUrl: String(pass.remoteWebUrl || ""),
          precomputedPairCode: payload.pairCode, e2eeKey: payload.e2eeKey, keyId: payload.keyId, pairUri,
        };
        sendJson(res, 200, { ok: true, bootstrapBundle: bundle, expiresAt: pass.precomputedExpiresAt || "", pairUri, hostId: payload.hostId, hostName: payload.hostName, usbUrl: payload.usbUrl, remoteUrls: payload.remoteUrls, e2eeKey: payload.e2eeKey, keyId: payload.keyId });
      },
    }),
  ];

  return {
    getKeyMeta: () => ({ hostId: keyState.hostId, hostName, keyId: keyState.keyId, e2eeKey: keyState.e2eeKey }),
    getDiscoveryPort: () => udp.port,
    getRemoteStatus,
    setFrpPublicUrl,
    setUnifiedRelayPublicUrl,
    getPairMeta: () => ({ hostId: keyState.hostId, hostName, keyId: keyState.keyId, e2eeKey: keyState.e2eeKey, ...scanUrls() }),
    touchActivity: () => sleepGuard.touch(),
    enforceRemoteE2eeGuard(req, res) {
      const hasRemoteHdr = Boolean(headerValue(req, "cf-connecting-ip") || headerValue(req, "x-forwarded-for") || headerValue(req, "x-real-ip") || headerValue(req, "forwarded") || headerValue(req, "x-exo-via"));
      const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
      if (!hasRemoteHdr && !(rawAddr && !isLoopbackAddr(rawAddr))) return false;
      let pathname = "/"; try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch {}
      if (pathname === "/api/exoskeleton/v1/e2ee" || pathname === "/api/exoskeleton/v1/e2ee/ping" || pathname === "/health") return false;
      sendJson(res, 426, { ok: false, error: E2EE_426_ERROR, hint: E2EE_426_HINT });
      return true;
    },
    dispose() {
      stopCloudflare();
      sleepGuard.dispose();
      if (udp.socket) { try { udp.socket.close(); } catch {} udp.socket = null; udp.port = 0; }
      while (disposers.length) { try { disposers.pop()?.(); } catch {} }
    },
  };
}
