/** Temporary authenticated ShellMind USB connection. No pairing, grants, or public listener. */
import http from "node:http";
import { isAbsolute } from "node:path";
import { createProjectProxy } from "./mobile-usb-project-proxy.mjs";
import { execFile } from "node:child_process";
import { findAdbBinary } from "./usb-ignite.mjs";

const readPaths = new Set(["/api/exoskeleton/mobile/status", "/api/exoskeleton/mobile/hosts"]);
const mobilePaths = new Set([
  "GET /api/exoskeleton/mobile/sessions", "POST /api/exoskeleton/mobile/sessions/create",
  "POST /api/exoskeleton/mobile/chat",
  "POST /api/exoskeleton/mobile/approve", "POST /api/exoskeleton/v1/e2ee",
]);
const streamPath = "/api/exoskeleton/v1/e2ee/stream";
const loopback = "127.0.0.1";

export function usbOptions(flags) {
  if (Object.keys(flags).some(k => !["read-only", "seconds", "json", "device-port", "project", "ticket", "send-once"].includes(k))) {
    throw new Error("请用 exo usb --help 核对参数。");
  }
  const requested = ["project", "ticket", "send-once"].some(k => Object.hasOwn(flags, k));
  const workspaceDir = String(flags.project ?? "").trim();
  const ticketId = String(flags.ticket ?? "").trim();
  if (requested && (!isAbsolute(workspaceDir) || !/^T-[0-9]{4,12}$/.test(ticketId))) {
    throw new Error("项目模式请同时指定 --project 绝对目录和 --ticket 工单编号。");
  }
  if (["read-only", "send-once"].some(k => Object.hasOwn(flags, k) && flags[k] !== true)
      || (flags["read-only"] && flags["send-once"])) {
    throw new Error("只读和发一封只能选一种，默认项目只读。");
  }
  const sendOnce = flags["send-once"] === true;
  return { workspaceDir, ticketId, sendOnce, readOnly: requested ? !sendOnce : flags["read-only"] === true,
    seconds: Number(flags.seconds ?? 900), devicePort: flags["device-port"] === undefined ? undefined : Number(flags["device-port"]) };
}

function defaultAdb(args) {
  return new Promise((resolve, reject) => {
    execFile(findAdbBinary(), args, { timeout: 4000, windowsHide: true, maxBuffer: 64 * 1024 }, (err, data) => {
      if (err) reject(new Error("USB 通信失败，请确认已连接并授权这台电脑。"));
      else resolve(String(data || "").trim());
    });
  });
}

async function physicalDevice(adb) {
  // -d selects an authorized physical USB transport and fails when ambiguous.
  const id = await adb(["-d", "get-serialno"]);
  if (!/^[\w.-]{1,96}$/.test(id) || /^(?:unknown$|emulator-|adb-.*_adb-tls-connect)/i.test(id)) {
    throw new Error("请选择一台已授权的 USB 真机。");
  }
  return id;
}

function authHeader(req) {
  const auth = req.headers.authorization || "";
  return /^Bearer [^\s,]{1,4096}$/i.test(auth) ? auth : "";
}

function reject(res, status) {
  res.writeHead(status, { "content-type": "application/json", connection: "close" });
  res.end(JSON.stringify({ ok: false, error: status === 401 ? "需要已配对的手机" : "该操作不在本次 USB 连接范围内" }));
}

/** Rebuild requests from explicit fields. The daemon's normal mobile handlers verify the original bearer. */
async function openMobileProxy(origin, readOnly, project, sendOnce, isConnected) {
  const root = new URL(origin);
  if (root.origin !== origin || root.protocol !== "http:" || root.hostname !== loopback || !root.port) {
    throw new Error("USB 仅可连接本机外骨骼中枢。");
  }
  const stats = { verified: 0, rejected: 0, streams: 0 };
  const sockets = new Set();
  const track = socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  };
  const projectRoute = project ? createProjectProxy({ root, project, sendOnce, stats, track, isConnected }) : null;
  const server = http.createServer({ requestTimeout: 30000, headersTimeout: 8000 }, (req, res) => {
    const authorization = authHeader(req);
    if (!authorization) return reject(res, 401);
    if (projectRoute) {
      projectRoute(req, res, authorization).catch(() => res.headersSent ? res.destroy() : reject(res, 502));
      return;
    }
    const path = req.url;
    const allowed = req.method === "GET" && readPaths.has(path);
    if (!allowed && (readOnly || !mobilePaths.has(req.method + " " + path))) return reject(res, 403);
    const size = Number(req.headers["content-length"] || 0);
    if (req.headers["transfer-encoding"] || !(size >= 0 && size <= 4 * 1024 * 1024)
      || (req.method === "GET" && size > 0)) return reject(res, 400);
    const upstream = http.request({
      host: loopback, port: root.port, path, method: req.method, agent: false,
      headers: { authorization, "content-type": "application/json", "content-length": String(size) },
    }, response => {
      if (response.statusCode === 200) stats.verified++;
      if ([401, 403].includes(response.statusCode)) stats.rejected++;
      res.writeHead(response.statusCode || 502, { "content-type": "application/json", "cache-control": "no-store" });
      response.on("error", () => res.destroy());
      response.pipe(res);
    });
    upstream.on("socket", track);
    upstream.setTimeout(60000, () => upstream.destroy());
    upstream.on("error", () => res.headersSent ? res.destroy() : reject(res, 502));
    res.once("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  server.on("connection", track);
  server.on("upgrade", (req, socket, head) => {
    const authorization = authHeader(req);
    const key = req.headers["sec-websocket-key"] || "";
    if (projectRoute || readOnly || !authorization || req.method !== "GET" || req.url !== streamPath
      || req.headers.upgrade?.toLowerCase() !== "websocket" || !/^[\w+/]{22}==$/.test(key)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = http.request({ host: loopback, port: root.port, path: streamPath, agent: false, headers: {
      authorization, upgrade: "websocket", connection: "Upgrade", "sec-websocket-version": "13", "sec-websocket-key": key,
    } });
    upstream.on("socket", track);
    upstream.on("error", () => socket.destroy());
    upstream.once("response", response => {
      response.resume();
      stats.rejected++;
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    });
    upstream.on("upgrade", (response, peer, rest) => {
      if (socket.destroyed || response.statusCode !== 101 || !response.headers["sec-websocket-accept"]) {
        peer.destroy();
        socket.destroy();
        return;
      }
      stats.streams++;
      socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: "
        + response.headers["sec-websocket-accept"] + "\r\n\r\n");
      if (rest.length) socket.write(rest);
      if (head.length) peer.write(head);
      socket.once("close", () => peer.destroy());
      peer.once("close", () => socket.destroy());
      peer.pipe(socket).pipe(peer);
    });
    upstream.end();
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, loopback, resolve); });
  return {
    port: server.address().port, stats,
    close() { server.close(); for (const socket of sockets) socket.destroy(); },
  };
}

export async function connectMobileUsb({ origin, adb = defaultAdb, readOnly = false, devicePort, project, sendOnce = false }) {
  if ((project != null && typeof project !== "function") || (sendOnce && (!project || readOnly))) throw new Error("项目连接参数冲突。");
  const port = devicePort ?? Number(new URL(origin).port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("手机 USB 端口须在 1024 到 65535 之间。");
  const serial = await physicalDevice(adb);
  const phone = (...args) => adb(["-s", serial, ...args]);
  if (!/^package:.*\/base\.apk/m.test(await phone("shell", "pm", "path", "io.github.shellmind"))) {
    throw new Error("这台手机未安装 ShellMind。");
  }
  const remote = "tcp:" + port;
  const mapped = async () => (await phone("reverse", "--list")).split(/\r?\n/)
    .map(line => line.trim().split(/\s+/)).find(parts => parts.at(-2) === remote)?.at(-1);
  if (await mapped()) throw new Error("手机端口已有连接，本次没有覆盖。");
  const proxy = await openMobileProxy(origin, readOnly, project, sendOnce, connected);
  const local = "tcp:" + proxy.port;
  let closed = false, created = false;
  async function connected() {
    try { return await physicalDevice(adb) === serial && await mapped() === local; }
    catch { return false; }
  }
  async function close() {
    if (closed) return;
    closed = true;
    proxy.close();
    if (created && await connected()) await phone("reverse", "--remove", remote);
  }
  try {
    await phone("reverse", "--no-rebind", remote, local);
    created = true;
    if (!await connected()) throw new Error("手机 USB 通道未建立，请重新插线后重试。");
    return { connected, close, devicePort: port, stats: proxy.stats };
  } catch (err) { await close(); throw err; }
}

export async function runMobileUsb({ origin, seconds = 900, readOnly = false, devicePort, started, project, sendOnce = false, workspaceDir }) {
  if (workspaceDir && !project) throw new Error("项目连接没有可验证的工单，未建立通道。");
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) throw new Error("连接时长须在 5 到 3600 秒之间。");
  const link = await connectMobileUsb({ origin, readOnly, devicePort, project, sendOnce });
  const until = Date.now() + seconds * 1000;
  let done = false;
  const stop = () => { done = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    started?.(link.devicePort);
    while (!done && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, Math.min(1500, until - Date.now())));
      if (!await link.connected()) break;
    }
    return link.stats;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await link.close();
  }
}

