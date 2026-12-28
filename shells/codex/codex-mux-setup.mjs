// Build the zero-dependency Windows native stdio launcher (`exo-codex-bridge.exe`)
// and manage one-click enable / disable / status for Codex Desktop `CODEX_CLI_PATH` integration.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bridgeMetaPath, bridgeRegistryDir, defaultExoHome, isPidAlive, resolveRealCodexBin } from "./codex-mux-bridge.mjs";
import { listClaimableIds, readClaimRecord } from "./delivery-claim.mjs";

const WINDOWS = process.platform === "win32";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BRIDGE_SCRIPT = join(HERE, "codex-mux-bridge.mjs");

const CSC_CANDIDATES = [
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
  "C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe",
];

export function defaultLauncherPath(exoHome = defaultExoHome()) {
  return join(exoHome, "bin", "exo-codex-bridge.exe");
}

export function findCscExe() {
  if (!WINDOWS) return null;
  for (const cand of CSC_CANDIDATES) {
    if (existsSync(cand)) return cand;
  }
  return null;
}

function escapeCSharpString(str) {
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

/**
 * Generate a ~60-line zero-dependency C# launcher that transparently inherits stdio,
 * spawns `node.exe <codex-mux-bridge.mjs> <args...>` with zero console popup,
 * preserves exact Win32 argument quoting and exit code, and passes its own path
 * via `EXO_CODEX_BRIDGE_LAUNCHER` to guarantee recursion safety.
 */
export function renderLauncherCSharpSource({ nodePath, bridgeScriptPath }) {
  const escapedNode = escapeCSharpString(resolve(nodePath));
  const escapedBridge = escapeCSharpString(resolve(bridgeScriptPath));
  return `using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

internal static class ExoCodexBridgeLauncher {
  private const string DefaultNodePath = "${escapedNode}";
  private const string DefaultBridgeScript = "${escapedBridge}";
  private const int STD_INPUT_HANDLE = -10;
  private const int STD_OUTPUT_HANDLE = -11;
  private const int STD_ERROR_HANDLE = -12;
  private const int STARTF_USESTDHANDLES = 0x00000100;
  private const uint CREATE_NO_WINDOW = 0x08000000;
  private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
  private const uint HANDLE_FLAG_INHERIT = 0x00000001;
  private const uint INFINITE = 0xFFFFFFFF;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct STARTUPINFO {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct PROCESS_INFORMATION {
    public IntPtr hProcess, hThread;
    public int dwProcessId, dwThreadId;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr GetStdHandle(int nStdHandle);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

  [DllImport("kernel32.dll")]
  private static extern IntPtr GetConsoleWindow();

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CreateProcessW(
    string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes,
    IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags,
    IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo,
    out PROCESS_INFORMATION lpProcessInformation);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool CloseHandle(IntPtr hObject);

  private static string QuoteArg(string arg) {
    if (string.IsNullOrEmpty(arg)) return "\\"\\"";
    bool needsQuotes = false;
    for (int i = 0; i < arg.Length; i++) {
      if (char.IsWhiteSpace(arg[i]) || arg[i] == '"') { needsQuotes = true; break; }
    }
    if (!needsQuotes) return arg;
    var sb = new StringBuilder();
    sb.Append('"');
    int backslashes = 0;
    for (int i = 0; i < arg.Length; i++) {
      char c = arg[i];
      if (c == '\\\\') { backslashes++; continue; }
      if (c == '"') { sb.Append('\\\\', backslashes * 2 + 1); sb.Append('"'); backslashes = 0; continue; }
      if (backslashes > 0) { sb.Append('\\\\', backslashes); backslashes = 0; }
      sb.Append(c);
    }
    if (backslashes > 0) sb.Append('\\\\', backslashes * 2);
    sb.Append('"');
    return sb.ToString();
  }

  private static void EnsureInheritable(IntPtr h) {
    if (h != IntPtr.Zero && h != new IntPtr(-1)) {
      SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    }
  }

  private static int Main(string[] args) {
    string nodeBin = Environment.GetEnvironmentVariable("EXO_NODE_BIN");
    if (string.IsNullOrWhiteSpace(nodeBin) || !File.Exists(nodeBin)) {
      nodeBin = File.Exists(DefaultNodePath) ? DefaultNodePath : "node.exe";
    }
    string bridgeScript = Environment.GetEnvironmentVariable("EXO_CODEX_BRIDGE_SCRIPT");
    if (string.IsNullOrWhiteSpace(bridgeScript)) bridgeScript = DefaultBridgeScript;
    if (!File.Exists(bridgeScript)) {
      Console.Error.WriteLine("[exo-codex-bridge] missing bridge script: " + bridgeScript);
      return 127;
    }

    try {
      string selfPath = Assembly.GetExecutingAssembly().Location;
      if (!string.IsNullOrWhiteSpace(selfPath)) {
        Environment.SetEnvironmentVariable("EXO_CODEX_BRIDGE_LAUNCHER", selfPath);
      }
    } catch { }

    var cmdLine = new StringBuilder();
    cmdLine.Append(QuoteArg(nodeBin));
    cmdLine.Append(' ');
    cmdLine.Append(QuoteArg(bridgeScript));
    for (int i = 0; i < args.Length; i++) {
      cmdLine.Append(' ');
      cmdLine.Append(QuoteArg(args[i]));
    }

    IntPtr hIn = GetStdHandle(STD_INPUT_HANDLE);
    IntPtr hOut = GetStdHandle(STD_OUTPUT_HANDLE);
    IntPtr hErr = GetStdHandle(STD_ERROR_HANDLE);
    EnsureInheritable(hIn);
    EnsureInheritable(hOut);
    EnsureInheritable(hErr);

    var si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = hIn;
    si.hStdOutput = hOut;
    si.hStdError = hErr;

    uint flags = CREATE_UNICODE_ENVIRONMENT;
    if (GetConsoleWindow() == IntPtr.Zero) {
      flags |= CREATE_NO_WINDOW;
    }

    try { Console.CancelKeyPress += (s, e) => { e.Cancel = true; }; } catch { }

    PROCESS_INFORMATION pi;
    string appName = File.Exists(nodeBin) ? nodeBin : null;
    if (!CreateProcessW(appName, cmdLine, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, null, ref si, out pi)) {
      int err = Marshal.GetLastWin32Error();
      Console.Error.WriteLine("[exo-codex-bridge] CreateProcessW failed: win32=" + err);
      return 1;
    }

    try {
      WaitForSingleObject(pi.hProcess, INFINITE);
      uint exitCode = 0;
      GetExitCodeProcess(pi.hProcess, out exitCode);
      return unchecked((int)exitCode);
    } finally {
      CloseHandle(pi.hThread);
      CloseHandle(pi.hProcess);
    }
  }
}
`;
}

/**
 * Compile `<exoHome>/bin/exo-codex-bridge.exe` via Windows built-in `csc.exe`.
 */
export function buildBridgeLauncher({
  exoHome = defaultExoHome(),
  outputPath,
  nodePath = process.execPath,
  bridgeScriptPath = DEFAULT_BRIDGE_SCRIPT,
  cscPath = findCscExe(),
} = {}) {
  if (!WINDOWS) {
    return { ok: false, reason: "windows_only", error: "Native .exe launcher build is only supported on Windows." };
  }
  if (!cscPath || !existsSync(cscPath)) {
    return { ok: false, reason: "csc_not_found", error: "Windows .NET Framework csc.exe was not found." };
  }
  if (!bridgeScriptPath || !existsSync(bridgeScriptPath)) {
    return { ok: false, reason: "bridge_script_missing", error: `Bridge script not found: ${bridgeScriptPath}` };
  }

  const targetExe = resolve(outputPath || defaultLauncherPath(exoHome));
  mkdirSync(dirname(targetExe), { recursive: true, mode: 0o700 });

  const csSource = renderLauncherCSharpSource({ nodePath, bridgeScriptPath });
  const suffix = `${process.pid}-${randomBytes(6).toString("hex")}`;
  const tempCs = join(tmpdir(), `exo-codex-bridge-${suffix}.cs`);
  const tempExe = `${targetExe}.${suffix}.tmp.exe`;
  writeFileSync(tempCs, csSource, "utf8");

  try {
    const res = spawnSync(
      cscPath,
      ["/nologo", "/optimize+", "/target:exe", `/out:${tempExe}`, tempCs],
      { windowsHide: true, shell: false, encoding: "utf8", timeout: 20000 },
    );
    if (res.error || res.status !== 0 || !existsSync(tempExe)) {
      const detail = [res.error?.message, res.stdout, res.stderr].filter(Boolean).join("\n").trim();
      return { ok: false, reason: "compile_failed", error: detail || `csc exited with ${res.status}` };
    }
    try {
      renameSync(tempExe, targetExe);
    } catch (renameErr) {
      // On Windows, a running .exe cannot be overwritten in-place, but can be renamed on the same volume.
      const backupExe = `${targetExe}.${suffix}.old`;
      try {
        if (existsSync(targetExe)) renameSync(targetExe, backupExe);
        renameSync(tempExe, targetExe);
        try { unlinkSync(backupExe); } catch { /* will be removable after old process exits */ }
      } catch (swapErr) {
        return {
          ok: false,
          reason: "replace_failed",
          error: swapErr?.message || renameErr?.message || "unable to replace launcher binary",
        };
      }
    }
    return {
      ok: true,
      launcherPath: targetExe,
      nodePath: resolve(nodePath),
      bridgeScriptPath: resolve(bridgeScriptPath),
      cscPath,
    };
  } finally {
    try { unlinkSync(tempCs); } catch {}
    try { if (existsSync(tempExe)) unlinkSync(tempExe); } catch {}
  }
}

function defaultReadUserEnv(name) {
  if (!WINDOWS) return process.env[name] ?? null;
  const res = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      `[Environment]::GetEnvironmentVariable('${name}', 'User')`,
    ],
    { windowsHide: true, shell: false, encoding: "utf8", timeout: 8000 },
  );
  if (res.error || res.status !== 0) return null;
  const val = String(res.stdout || "").replace(/\r?\n$/, "");
  return val || null;
}

function defaultWriteUserEnv(name, value) {
  if (!WINDOWS) throw new Error("windows_only");
  const psValue = value === null ? "$null" : `'${String(value).replace(/'/g, "''")}'`;
  const res = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      `[Environment]::SetEnvironmentVariable('${name}', ${psValue}, 'User')`,
    ],
    { windowsHide: true, shell: false, encoding: "utf8", timeout: 10000 },
  );
  if (res.error || res.status !== 0) {
    throw new Error((res.stderr || res.error?.message || `exit ${res.status}`).trim());
  }
}

function parseBridgeCandidate(filePath, { pruneStale = true, isPrimaryPointer = false } = {}) {
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    const host = typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : "127.0.0.1";
    if (!LOOPBACK_HOSTS.has(host)) return null;
    if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) return null;
    if (!isPidAlive(parsed.pid)) {
      if (pruneStale) {
        try { unlinkSync(filePath); } catch {}
      }
      return null;
    }
    if (!Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) return null;
    if (typeof parsed.token !== "string" || parsed.token.length < 16) return null;
    const activeSessionIds = Array.isArray(parsed.activeSessionIds)
      ? parsed.activeSessionIds.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim())
      : [];
    return {
      version: 1,
      pid: parsed.pid,
      ppid: Number.isInteger(parsed.ppid) ? parsed.ppid : null,
      codexPid: Number.isInteger(parsed.codexPid) ? parsed.codexPid : null,
      host,
      port: parsed.port,
      token: parsed.token,
      role: typeof parsed.role === "string" ? parsed.role : "",
      kind: typeof parsed.kind === "string" ? parsed.kind : "",
      activeSessionIds,
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
      metaFile: filePath,
      isPrimaryPointer,
    };
  } catch {
    return null;
  }
}

function scanBridgeCandidates(exoHome, { sessionId = "", pruneStale = true } = {}) {
  const byKey = new Map();
  const keyOf = (m) => `${m.pid}:${m.host}:${m.port}:${m.token}`;
  const primaryFile = bridgeMetaPath(exoHome);
  const primary = parseBridgeCandidate(primaryFile, { pruneStale, isPrimaryPointer: true });
  if (primary) byKey.set(keyOf(primary), primary);

  const regDir = bridgeRegistryDir(exoHome);
  try {
    for (const entry of readdirSync(regDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/^bridge-\d+\.json$/i.test(entry.name)) continue;
      const cand = parseBridgeCandidate(join(regDir, entry.name), { pruneStale, isPrimaryPointer: false });
      if (!cand) continue;
      const k = keyOf(cand);
      const prev = byKey.get(k);
      if (prev) {
        byKey.set(k, {
          ...prev,
          ...cand,
          isPrimaryPointer: prev.isPrimaryPointer || cand.isPrimaryPointer,
          activeSessionIds: cand.activeSessionIds.length ? cand.activeSessionIds : prev.activeSessionIds,
        });
      } else {
        byKey.set(k, cand);
      }
    }
  } catch { /* registry dir may not exist yet */ }

  const cleanSid = typeof sessionId === "string" ? sessionId.trim() : "";
  const list = [...byKey.values()];
  list.sort((a, b) => {
    if (cleanSid) {
      const aHit = a.activeSessionIds.includes(cleanSid) ? 0 : 1;
      const bHit = b.activeSessionIds.includes(cleanSid) ? 0 : 1;
      if (aHit !== bHit) return aHit - bHit;
    }
    const aPtr = a.isPrimaryPointer ? 0 : 1;
    const bPtr = b.isPrimaryPointer ? 0 : 1;
    if (aPtr !== bPtr) return aPtr - bPtr;
    const aPri = (a.role === "primary" || a.kind === "desktop") ? 0 : 1;
    const bPri = (b.role === "primary" || b.kind === "desktop") ? 0 : 1;
    if (aPri !== bPri) return aPri - bPri;
    const aTs = Date.parse(a.startedAt || "") || Number.MAX_SAFE_INTEGER;
    const bTs = Date.parse(b.startedAt || "") || Number.MAX_SAFE_INTEGER;
    return aTs - bTs;
  });
  return list;
}

function probeBridgeConnectivity(meta, timeoutMs = 1500) {
  return new Promise((resolveProbe) => {
    if (!meta || !Number.isInteger(meta.port) || typeof meta.token !== "string") {
      return resolveProbe({ ok: false });
    }
    let settled = false;
    let buf = "";
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      resolveProbe(result);
    };
    const socket = createConnection({ host: meta.host || "127.0.0.1", port: meta.port });
    const timer = setTimeout(() => finish({ ok: false }), timeoutMs);
    timer.unref?.();
    socket.once("connect", () => {
      socket.write(`${JSON.stringify({ type: "auth", token: meta.token })}\n`);
    });
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        if (msg?.type === "auth_result" && msg?.ok === true) {
          finish({
            ok: true,
            codexPid: msg.codexPid ?? meta.codexPid ?? null,
            role: msg.role || meta.role || "",
            kind: msg.kind || meta.kind || "",
            activeSessionIds: Array.isArray(msg.activeSessionIds) ? msg.activeSessionIds : meta.activeSessionIds,
          });
        } else {
          finish({ ok: false });
        }
      } catch {
        finish({ ok: false });
      }
    });
    socket.once("error", () => finish({ ok: false }));
    socket.once("close", () => finish({ ok: false }));
  });
}

function probeBridgeTargetReachable(meta, sessionId, timeoutMs = 2000) {
  return new Promise((resolveProbe) => {
    if (!meta || !UUID_RE.test(sessionId)) return resolveProbe(false);
    let settled = false;
    let authed = false;
    let initialized = false;
    let buf = "";
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      resolveProbe(ok);
    };
    const socket = createConnection({ host: meta.host || "127.0.0.1", port: meta.port });
    const timer = setTimeout(() => finish(false), timeoutMs);
    timer.unref?.();
    const send = (obj) => {
      try { socket.write(`${JSON.stringify(obj)}\n`); } catch { finish(false); }
    };
    socket.once("connect", () => send({ type: "auth", token: meta.token }));
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { return finish(false); }
        if (!authed) {
          if (msg?.type === "auth_result" && msg?.ok === true) {
            authed = true;
            send({ id: 1, method: "initialize", params: { clientInfo: { name: "exo_probe", version: "1.0" } } });
          } else {
            return finish(false);
          }
          continue;
        }
        if (!initialized && msg.id === 1) {
          if (msg.error) return finish(false);
          initialized = true;
          send({ method: "initialized" });
          send({ id: 2, method: "thread/read", params: { threadId: sessionId, includeTurns: false } });
          continue;
        }
        if (initialized && msg.id === 2) {
          if (msg.error) return finish(false);
          const thread = msg.result?.thread ?? msg.result;
          const ok = Boolean(thread && thread.id === sessionId && thread.canAcceptDirectInput !== false);
          return finish(ok);
        }
      }
    });
    socket.once("error", () => finish(false));
    socket.once("close", () => finish(false));
  });
}

function samePath(a, b) {
  if (!a || !b || !isAbsolute(a) || !isAbsolute(b)) return false;
  const ra = resolve(a);
  const rb = resolve(b);
  return WINDOWS ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function isDirectMain(metaUrl) {
  if (import.meta.main === true) return true;
  if (!process.argv[1]) return false;
  try {
    const a = realpathSync(fileURLToPath(metaUrl));
    const b = realpathSync(resolve(process.argv[1]));
    return WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return samePath(fileURLToPath(metaUrl), resolve(process.argv[1]));
  }
}

/**
 * Inspect launcher build state, `CODEX_CLI_PATH` binding, real `codex.exe` discovery,
 * multi-instance Mux Bridge runtime connectivity, and explicit 4-layer status:
 *   1. `configured`      - background-receive config enabled
 *   2. `bridgeOnline`    - control bridge process alive & TCP/auth healthy
 *   3. `targetReachable` - target session reachability (boolean when sessionId specified, else null)
 *   4. `deliveryState`   - delivery receipt state from claim ledger / caller context
 */
export async function getMuxBridgeStatus({
  exoHome = defaultExoHome(),
  env = process.env,
  launcherPath = defaultLauncherPath(exoHome),
  readUserEnv = defaultReadUserEnv,
  sessionId = "",
  deliveryId = "",
  deliveryState: explicitDeliveryState = null,
  probeTarget = true,
} = {}) {
  const userCliPath = readUserEnv("CODEX_CLI_PATH");
  const launcherBuilt = existsSync(launcherPath);
  const configured = Boolean(userCliPath && samePath(userCliPath, launcherPath));
  const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
  const cleanDeliveryId = typeof deliveryId === "string" ? deliveryId.trim() : "";

  let realCodexBin = null;
  let realCodexError = null;
  try {
    realCodexBin = resolveRealCodexBin({ env, selfPaths: [launcherPath] });
  } catch (err) {
    realCodexError = err?.message || String(err);
  }

  const metaFile = bridgeMetaPath(exoHome);
  const candidates = scanBridgeCandidates(exoHome, { sessionId: cleanSessionId, pruneStale: true });
  const bridges = [];
  for (const cand of candidates) {
    const probe = await probeBridgeConnectivity(cand);
    bridges.push({
      pid: cand.pid,
      ppid: cand.ppid,
      codexPid: probe.codexPid ?? cand.codexPid ?? null,
      port: cand.port,
      role: probe.role || cand.role || "",
      kind: probe.kind || cand.kind || "",
      activeSessionIds: probe.activeSessionIds || cand.activeSessionIds || [],
      startedAt: cand.startedAt || null,
      metaFile: cand.metaFile,
      isPrimaryPointer: cand.isPrimaryPointer,
      healthy: probe.ok === true,
      _raw: cand,
    });
  }

  const healthyBridges = bridges.filter((b) => b.healthy);
  const activeBridge = healthyBridges[0] || null;
  const bridgeOnline = Boolean(activeBridge);

  let targetReachable = null;
  if (cleanSessionId) {
    if (!bridgeOnline) {
      targetReachable = false;
    } else if (probeTarget) {
      let reachable = false;
      for (const b of healthyBridges) {
        if (await probeBridgeTargetReachable(b._raw, cleanSessionId)) {
          reachable = true;
          break;
        }
      }
      targetReachable = reachable;
    }
  }

  let resolvedDeliveryState = explicitDeliveryState;
  if (resolvedDeliveryState == null) {
    if (cleanDeliveryId) {
      const rec = readClaimRecord(exoHome, cleanDeliveryId);
      resolvedDeliveryState = rec?.state || "unknown";
    } else {
      const pending = listClaimableIds(exoHome, cleanSessionId ? { sessionId: cleanSessionId } : {});
      resolvedDeliveryState = pending.length > 0 ? "waiting_host" : "idle";
    }
  }

  const runtime = activeBridge
    ? {
      running: true,
      metaFile: activeBridge.metaFile,
      pid: activeBridge.pid,
      codexPid: activeBridge.codexPid ?? null,
      port: activeBridge.port,
      startedAt: activeBridge.startedAt || null,
      role: activeBridge.role || null,
      kind: activeBridge.kind || null,
    }
    : { running: false, metaFile, pid: null, port: null, startedAt: null };

  const publicBridges = bridges.map(({ _raw, ...pub }) => pub);
  const enabled = configured && launcherBuilt;

  return {
    ok: true,
    enabled,
    configured,
    bridgeOnline,
    targetReachable,
    deliveryState: resolvedDeliveryState,
    layers: {
      configured,
      bridgeOnline,
      targetReachable,
      deliveryState: resolvedDeliveryState,
    },
    restartRequired: enabled && !bridgeOnline,
    launcherBuilt,
    launcherPath,
    userCodexCliPath: userCliPath,
    cscAvailable: Boolean(findCscExe()),
    realCodexBin,
    ...(realCodexError ? { realCodexError } : {}),
    activeBridgeCount: healthyBridges.length,
    bridges: publicBridges,
    runtime,
  };
}

/**
 * Build launcher executable and point user-level `CODEX_CLI_PATH` to it.
 */
export async function enableMuxBridge({
  exoHome = defaultExoHome(),
  env = process.env,
  launcherPath = defaultLauncherPath(exoHome),
  nodePath = process.execPath,
  bridgeScriptPath = DEFAULT_BRIDGE_SCRIPT,
  cscPath = findCscExe(),
  readUserEnv = defaultReadUserEnv,
  writeUserEnv = defaultWriteUserEnv,
} = {}) {
  let realCodexBin;
  try {
    realCodexBin = resolveRealCodexBin({ env, selfPaths: [launcherPath] });
  } catch (err) {
    return { ok: false, reason: "real_codex_not_found", error: err?.message || String(err) };
  }

  const built = buildBridgeLauncher({
    exoHome,
    outputPath: launcherPath,
    nodePath,
    bridgeScriptPath,
    cscPath,
  });
  if (!built.ok) return built;

  const previousCodexCliPath = readUserEnv("CODEX_CLI_PATH");
  try {
    writeUserEnv("CODEX_CLI_PATH", built.launcherPath);
  } catch (err) {
    return { ok: false, reason: "env_write_failed", error: err?.message || String(err), launcherPath: built.launcherPath };
  }

  return {
    ok: true,
    enabled: true,
    launcherPath: built.launcherPath,
    realCodexBin,
    previousCodexCliPath,
    restartRequired: true,
  };
}

/**
 * Remove user-level `CODEX_CLI_PATH` if it points to the Exoskeleton bridge launcher (or when `force: true`).
 */
export async function disableMuxBridge({
  exoHome = defaultExoHome(),
  launcherPath = defaultLauncherPath(exoHome),
  force = false,
  readUserEnv = defaultReadUserEnv,
  writeUserEnv = defaultWriteUserEnv,
} = {}) {
  const current = readUserEnv("CODEX_CLI_PATH");
  if (!current) {
    return { ok: true, disabled: true, changed: false, previousCodexCliPath: null };
  }
  if (!force && !samePath(current, launcherPath)) {
    return {
      ok: false,
      reason: "custom_codex_cli_path",
      error: `CODEX_CLI_PATH points to a different target (${current}); pass force=true to clear.`,
      previousCodexCliPath: current,
    };
  }
  try {
    writeUserEnv("CODEX_CLI_PATH", null);
  } catch (err) {
    return { ok: false, reason: "env_clear_failed", error: err?.message || String(err) };
  }
  return {
    ok: true,
    disabled: true,
    changed: true,
    previousCodexCliPath: current,
    restartRequired: true,
  };
}

// CLI entrypoint (Node 20/22+ compatible)
if (isDirectMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || "status";
  let exoHome = defaultExoHome(process.env);
  let launcherPath;
  let force = false;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "--exo-home" && argv[i + 1]) {
      exoHome = argv[++i];
    } else if (argv[i] === "--launcher-path" && argv[i + 1]) {
      launcherPath = argv[++i];
    } else if (argv[i] === "--force") {
      force = true;
    }
  }

  const run = async () => {
    if (cmd === "status") return getMuxBridgeStatus({ exoHome, ...(launcherPath ? { launcherPath } : {}) });
    if (cmd === "build-launcher") return buildBridgeLauncher({ exoHome, ...(launcherPath ? { outputPath: launcherPath } : {}) });
    if (cmd === "enable") return enableMuxBridge({ exoHome, ...(launcherPath ? { launcherPath } : {}) });
    if (cmd === "disable") return disableMuxBridge({ exoHome, ...(launcherPath ? { launcherPath } : {}), force });
    return { ok: false, reason: "unknown_command", usage: "status | build-launcher | enable | disable" };
  };

  run()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result?.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
      process.exit(1);
    });
}
