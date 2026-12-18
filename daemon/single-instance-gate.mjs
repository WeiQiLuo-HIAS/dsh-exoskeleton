/**
 * OS-kernel-enforced single-instance gate (`daemon/single-instance-gate.mjs`).
 *
 * Uses a native OS IPC channel (Windows Named Pipe with `exclusive: true` ->
 * `FILE_FLAG_FIRST_PIPE_INSTANCE`, or POSIX Unix Domain Socket) keyed by the
 * canonical `exoHome` directory. The OS kernel physically guarantees that at most
 * ONE process per `exoHome` can acquire the gate — even under 20+ simultaneous
 * cold starts — and automatically reclaims the pipe in 0 ms on crash or SIGKILL.
 *
 * Pure Node ESM, zero external dependencies, strictly <= 180 LOC.
 */
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const ALREADY_RUNNING_CODE = "EEXOSKELETON_ALREADY_RUNNING";

export function normalizeGateKey(exoHome) {
  const canonical = resolve(String(exoHome || "")).replace(/[\\/]+$/, "");
  const normalized = process.platform === "win32" ? canonical.toLowerCase() : canonical;
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

export function resolveSingleInstanceGatePath(exoHome) {
  const hash = normalizeGateKey(exoHome);
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\exoskeleton-core-${hash}`;
  }
  const preferred = join(resolve(String(exoHome || "")), `core-${hash.slice(0, 8)}.sock`);
  if (Buffer.byteLength(preferred, "utf8") <= 96) return preferred;
  return join(tmpdir(), `exo-core-${hash}.sock`);
}

/**
 * Probe the OS-level single-instance gate without touching DNS or HTTP.
 * Returns parsed JSON metadata from the live holder (including `{ starting: true }`
 * while booting, or `{ ok: true, pid, origin, ... }` once ready), or `null` if no
 * active listener holds the gate.
 */
export function querySingleInstanceGate(exoHome, timeoutMs = 450) {
  const gatePath = resolveSingleInstanceGatePath(exoHome);
  const budget = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : 450;

  return new Promise((resolveQuery) => {
    let settled = false;
    let raw = "";
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch { /* ignore */ }
      resolveQuery(val);
    };

    const socket = net.createConnection({ path: gatePath });
    socket.setEncoding("utf8");

    const timer = setTimeout(() => finish(null), budget);
    timer.unref?.();

    socket.on("data", (chunk) => {
      raw += chunk;
      const nl = raw.indexOf("\n");
      if (nl >= 0 || raw.length > 32 * 1024) {
        const line = (nl >= 0 ? raw.slice(0, nl) : raw).trim();
        try {
          const parsed = line ? JSON.parse(line) : null;
          finish(parsed && typeof parsed === "object" ? parsed : null);
        } catch {
          finish(null);
        }
      }
    });

    socket.on("end", () => {
      const line = raw.trim();
      if (!line) {
        finish(null);
        return;
      }
      try {
        const parsed = JSON.parse(line);
        finish(parsed && typeof parsed === "object" ? parsed : null);
      } catch {
        finish(null);
      }
    });

    socket.on("error", () => finish(null));
  });
}

function listenExclusive(server, gatePath) {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (err) => {
      server.off("listening", onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolveListen();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ path: gatePath, exclusive: true });
  });
}

function createAlreadyRunningError(gatePath, existingInstance) {
  const holderPid = existingInstance?.pid ? ` (pid=${existingInstance.pid})` : "";
  const holderOrigin = existingInstance?.origin ? ` at ${existingInstance.origin}` : "";
  const err = new Error(`Exoskeleton daemon already holds OS gate ${gatePath}${holderPid}${holderOrigin}`);
  err.code = ALREADY_RUNNING_CODE;
  err.gatePath = gatePath;
  err.existingInstance = existingInstance || null;
  return err;
}

/**
 * Atomically acquire the OS-kernel single-instance gate for `exoHome`.
 * Must be called at the very start of daemon boot before opening SQLite,
 * creating pools, or touching network interfaces.
 */
export async function acquireSingleInstanceGate({ exoHome, getInfo }) {
  const gatePath = resolveSingleInstanceGatePath(exoHome);
  if (process.platform !== "win32") {
    mkdirSync(dirname(gatePath), { recursive: true });
  }

  const infoFn = typeof getInfo === "function" ? getInfo : () => ({ ok: true, pid: process.pid });
  const createGateServer = () => {
    const srv = net.createServer((socket) => {
      socket.on("error", () => { /* client may disconnect immediately after reading or timeout */ });
      try {
        const payload = JSON.stringify(infoFn() || { ok: true, pid: process.pid }) + "\n";
        socket.end(payload);
      } catch {
        try { socket.destroy(); } catch { /* ignore */ }
      }
    });
    srv.on("error", () => { /* handled during listen or ignored post-bind */ });
    return srv;
  };

  let server = createGateServer();
  try {
    await listenExclusive(server, gatePath);
  } catch (err) {
    try { server.close(); } catch { /* ignore */ }
    const code = err && typeof err === "object" ? err.code : "";
    if (code !== "EADDRINUSE" && code !== "EACCES" && code !== "EPERM" && code !== "EBUSY") {
      throw err;
    }

    // On POSIX, a crashed process can leave a dead .sock file on disk; verify liveness first.
    if (process.platform !== "win32" && code === "EADDRINUSE") {
      const live = await querySingleInstanceGate(exoHome, 350);
      if (live) {
        throw createAlreadyRunningError(gatePath, live);
      }
      try { rmSync(gatePath, { force: true }); } catch { /* ignore */ }
      server = createGateServer();
      try {
        await listenExclusive(server, gatePath);
      } catch {
        try { server.close(); } catch { /* ignore */ }
        const raced = await querySingleInstanceGate(exoHome, 350);
        throw createAlreadyRunningError(gatePath, raced);
      }
    } else {
      const existing = await querySingleInstanceGate(exoHome, 450);
      throw createAlreadyRunningError(gatePath, existing);
    }
  }

  let closed = false;
  async function release() {
    if (closed) return;
    closed = true;
    await new Promise((resolveClose) => {
      try {
        server.close(() => resolveClose());
      } catch {
        resolveClose();
      }
    });
    if (process.platform !== "win32") {
      try { rmSync(gatePath, { force: true }); } catch { /* ignore */ }
    }
  }

  return { gatePath, release };
}
