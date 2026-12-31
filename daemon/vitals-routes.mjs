/**
 * Real-time vitals, zero-intrusion onboarding auto-detection, and safe Git undo routes
 * for Exoskeleton Core Daemon (`daemon/vitals-routes.mjs`).
 *
 * Pure Node ESM, zero external dependencies. Never fabricates green status or token metrics.
 */
import { execFile } from "node:child_process";
import { metadataAvailability } from "./history-availability.mjs";
import { validActiveSource } from "./ag-visible-source.mjs";
import { existsSync, statSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  headerValue,
  isLoopbackAddress,
  isLoopbackHostHeader,
  readJsonBody as readJsonBodyShared,
  sendJson,
} from "../core/shared-http.mjs";
import {
  captureLocalFileSnapshot,
  listLocalSnapshots,
  recordWorkspaceBackupSnapshot,
  restoreLocalSnapshot,
  scanWorkspaceFilesForSnapshot,
} from "./local-backup-snapshot.mjs";

const execFileAsync = promisify(execFile);

const MAX_JSON_BODY_BYTES = 512 * 1024;
const MAX_LATENCY_SAMPLES = 20;
const MAX_INTERNAL_EVENTS = 24;
const MAX_RECENT_EVENTS = 12;
const GIT_COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;
const GIT_IDENTITY_ARGS = ["-c", "user.name=Exoskeleton", "-c", "user.email=local@exoskeleton.invalid"];
const readJsonBody = (req) => readJsonBodyShared(req, MAX_JSON_BODY_BYTES);

function defaultCheckLocalAccess(req) {
  if (req?.socket === undefined && req?.connection === undefined && req?.headers === undefined) {
    return { ok: true, status: 200, error: "" };
  }
  const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
  if (rawAddr && !isLoopbackAddress(rawAddr)) {
    return { ok: false, status: 403, error: "仅允许本机回环地址访问外骨骼运行状态接口" };
  }
  for (const proxy of ["x-forwarded-for", "x-real-ip", "forwarded"]) {
    if (headerValue(req, proxy)) {
      return { ok: false, status: 403, error: `禁止通过代理头 (${proxy}) 访问本地中枢接口` };
    }
  }
  const host = headerValue(req, "host");
  if (host && !isLoopbackHostHeader(host)) {
    return { ok: false, status: 403, error: "非法 Host 请求头" };
  }
  const origin = headerValue(req, "origin");
  if (origin) {
    if (origin === "null") {
      return { ok: false, status: 403, error: "禁止来自 null 来源的请求" };
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return { ok: false, status: 403, error: "非法 Origin 请求头" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, status: 403, error: "不支持的 Origin 协议" };
    }
    if (host && parsed.host.toLowerCase() !== host.toLowerCase()) {
      return { ok: false, status: 403, error: "跨源请求已被本地中枢拦截" };
    }
    if (!host && !isLoopbackHostHeader(parsed.host)) {
      return { ok: false, status: 403, error: "非本机来源请求已被拦截" };
    }
  }
  return { ok: true, status: 200, error: "" };
}

function finiteNonNeg(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function toIsoDate(value) {
  if (!value) return "";
  if (typeof value === "string") {
    const t = Date.parse(value);
    return Number.isFinite(t) ? new Date(t).toISOString() : "";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return "";
}

function normalizeConnectedShells(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const hostId = typeof item.hostId === "string" ? item.hostId.trim() : "";
    if (!hostId) continue;
    out.push({
      hostId,
      hostName: typeof item.hostName === "string" && item.hostName.trim() ? item.hostName.trim() : hostId,
      connected: item.connected !== false,
      capabilities: Array.isArray(item.capabilities) ? item.capabilities.filter((c) => typeof c === "string") : [],
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
    });
  }
  return out;
}

function countActiveTasks(snap) {
  if (!snap || typeof snap !== "object") return 0;
  let count = 0;
  if (Array.isArray(snap.tickets)) {
    for (const t of snap.tickets) {
      const st = String(t?.status || "").toLowerCase();
      if (st === "in_progress" || st === "inprogress" || st === "running" || st === "working" || st === "active") {
        count += 1;
      }
    }
  } else if (snap.tickets && typeof snap.tickets === "object") {
    const cols = snap.tickets.columns && typeof snap.tickets.columns === "object" ? snap.tickets.columns : null;
    if (cols) {
      if (Array.isArray(cols.inProgress)) count = Math.max(count, cols.inProgress.length);
      if (Array.isArray(cols.in_progress)) count = Math.max(count, cols.in_progress.length);
    }
    const counts = snap.tickets.counts && typeof snap.tickets.counts === "object" ? snap.tickets.counts : null;
    if (counts) {
      if (typeof counts.inProgress === "number" && Number.isFinite(counts.inProgress) && counts.inProgress >= 0) {
        count = Math.max(count, Math.floor(counts.inProgress));
      }
      if (typeof counts.in_progress === "number" && Number.isFinite(counts.in_progress) && counts.in_progress >= 0) {
        count = Math.max(count, Math.floor(counts.in_progress));
      }
    }
  }
  if (Array.isArray(snap.activeTasks)) {
    count = Math.max(count, snap.activeTasks.length);
  }
  if (Array.isArray(snap.workers)) {
    const busyWorkers = snap.workers.filter((w) => {
      const st = String(w?.status || "").toLowerCase();
      return st === "running" || st === "working" || st === "busy";
    }).length;
    count = Math.max(count, busyWorkers);
  }
  if (typeof snap.activeTasksCount === "number" && Number.isFinite(snap.activeTasksCount) && snap.activeTasksCount >= 0) {
    count = Math.max(count, Math.floor(snap.activeTasksCount));
  }
  return count;
}

function extractEventsFromState(snap) {
  if (!snap || typeof snap !== "object") return [];
  const rawList = Array.isArray(snap.timelineTail)
    ? snap.timelineTail
    : Array.isArray(snap.timeline)
      ? snap.timeline
      : Array.isArray(snap.events)
        ? snap.events
        : Array.isArray(snap.activity)
          ? snap.activity
          : Array.isArray(snap.recentEvents)
            ? snap.recentEvents
            : [];
  const out = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const ev = rawList[i];
    if (!ev || typeof ev !== "object") continue;
    const title = String(ev.title || ev.summary || ev.event || ev.topic || ev.type || ev.kind || "").trim();
    if (!title) continue;
    const detail = String(ev.detail || ev.message || ev.description || ev.text || (ev.actor && ev.topic && ev.summary ? `${ev.actor} · ${ev.topic}` : "") || "").trim();
    const at = toIsoDate(ev.at || ev.timestamp || ev.time || ev.createdAt) || "";
    const kind = String(ev.kind || ev.level || ev.type || "info").trim();
    out.push({
      id: String(ev.id || ev.eventId || `state-${i}-${at || title}`),
      title,
      detail,
      at,
      kind,
    });
  }
  return out;
}

function extractStateTokenTelemetry(snap) {
  const src = snap?.tokenStats || snap?.telemetry?.tokens || snap?.usage;
  if (!src || typeof src !== "object") return null;
  const sessionTotal = finiteNonNeg(src.sessionTotalTokens ?? src.totalTokens);
  const currentCtx = finiteNonNeg(src.currentContextTokens ?? src.contextTokens);
  const todayTotal = finiteNonNeg(src.todayTotalTokens);
  if (sessionTotal === null && currentCtx === null && todayTotal === null) return null;
  const cacheRead = finiteNonNeg(src.cacheReadTokens ?? src.cachedTokens) ?? 0;
  const newInput = finiteNonNeg(src.newInputTokens ?? src.inputTokens) ?? 0;
  const output = finiteNonNeg(src.outputTokens) ?? 0;
  const explicitRate = finiteNonNeg(src.cacheHitRate);
  const computedRate =
    explicitRate !== null
      ? Math.min(100, Math.round(explicitRate * 10) / 10)
      : cacheRead + newInput > 0
        ? Math.round((cacheRead / (cacheRead + newInput)) * 1000) / 10
        : null;
  return {
    available: true,
    currentContextTokens: currentCtx,
    sessionTotalTokens: sessionTotal ?? (cacheRead + newInput + output),
    todayTotalTokens: todayTotal ?? sessionTotal ?? (cacheRead + newInput + output),
    cacheReadTokens: cacheRead,
    newInputTokens: newInput,
    outputTokens: output,
    cacheHitRate: computedRate,
    callCount: finiteNonNeg(src.callCount ?? src.calls) ?? 0,
    sources: Array.isArray(src.sources) ? src.sources : ["state"],
    updatedAt: toIsoDate(src.updatedAt) || new Date().toISOString(),
    message: "",
  };
}

function computeLatencySummary(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      currentMs: null,
      avgMs: null,
      minMs: null,
      maxMs: null,
      availabilityPct: null,
      externalAvailabilityPct: null,
      selfProbeOnly: true,
      externalVerified: false,
      scopeLabel: "尚未探活",
      sampleCount: 0,
      lastCheckedAt: null,
      lastOk: null,
    };
  }
  const okSamples = samples.filter((s) => s.ok && typeof s.ms === "number" && Number.isFinite(s.ms));
  const externalSamples = samples.filter((s) => s.selfProbe !== true && s.target !== "local-daemon");
  const okExternal = externalSamples.filter((s) => s.ok && typeof s.ms === "number" && Number.isFinite(s.ms));
  const last = samples[samples.length - 1];
  const avgMs =
    okSamples.length > 0
      ? Math.round((okSamples.reduce((acc, s) => acc + s.ms, 0) / okSamples.length) * 10) / 10
      : null;
  const minMs = okSamples.length > 0 ? Math.min(...okSamples.map((s) => s.ms)) : null;
  const maxMs = okSamples.length > 0 ? Math.max(...okSamples.map((s) => s.ms)) : null;
  const availabilityPct = Math.round((okSamples.length / samples.length) * 1000) / 10;
  const externalAvailabilityPct =
    externalSamples.length > 0 ? Math.round((okExternal.length / externalSamples.length) * 1000) / 10 : null;
  const selfProbeOnly = externalSamples.length === 0;
  return {
    currentMs: last && typeof last.ms === "number" ? last.ms : null,
    avgMs,
    minMs,
    maxMs,
    availabilityPct,
    externalAvailabilityPct,
    selfProbeOnly,
    externalVerified: okExternal.length > 0,
    scopeLabel: selfProbeOnly ? "仅本地回环自检（未验证外部/跨端链路）" : "已含外部链路实测",
    sampleCount: samples.length,
    lastCheckedAt: last?.at || null,
    lastOk: last ? Boolean(last.ok) : null,
  };
}

function defaultLoopbackProbe(port, timeoutMs = 2500) {
  const startedNs = process.hrtime.bigint();
  const at = new Date().toISOString();
  if (!Number.isInteger(port) || port <= 0) {
    return Promise.resolve({
      at,
      ms: 0,
      ok: false,
      statusCode: 0,
      target: "local-daemon",
      selfProbe: true,
      probeScope: "local_self",
      error: "本地中枢端口尚未就绪",
    });
  }
  return new Promise((resolveProbe) => {
    const req = http.get(
      {
        hostname: "127.0.0.1",
        port,
        path: "/health",
        timeout: timeoutMs,
        headers: { "cache-control": "no-store" },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { if (body.length < 4096) body += c; });
        res.on("end", () => {
          const ms = Math.max(0.1, Math.round(Number(process.hrtime.bigint() - startedNs) / 1e5) / 10);
          let payloadOk = true;
          if (body.trim()) {
            try {
              const parsed = JSON.parse(body);
              if (parsed && typeof parsed === "object" && parsed.ok === false) payloadOk = false;
            } catch { /* non-JSON health body allowed for legacy health checks */ }
          }
          const ok = (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 400 && payloadOk;
          resolveProbe({
            at,
            ms,
            ok,
            statusCode: res.statusCode || 0,
            target: "local-daemon",
            selfProbe: true,
            probeScope: "local_self",
            ...(ok ? {} : { error: !payloadOk ? "本地中枢 /health 返回 ok:false" : `探活返回 HTTP ${res.statusCode}` }),
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("探活超时"));
    });
    req.on("error", (err) => {
      const ms = Math.max(0.1, Math.round(Number(process.hrtime.bigint() - startedNs) / 1e5) / 10);
      resolveProbe({
        at,
        ms,
        ok: false,
        statusCode: 0,
        target: "local-daemon",
        selfProbe: true,
        probeScope: "local_self",
        error: err instanceof Error ? err.message : String(err),
      });
    });
  });
}

function defaultPathExists(targetPath) {
  try {
    return existsSync(targetPath);
  } catch {
    return false;
  }
}

function defaultWhich(cmd, env = process.env, pathExistsFn = defaultPathExists) {
  const clean = String(cmd || "").trim();
  if (!clean || /[\\/\0]/.test(clean)) return false;
  const rawPath = env?.PATH || env?.Path || "";
  if (!rawPath) return false;
  const dirs = rawPath.split(delimiter).filter(Boolean);
  const isWin = process.platform === "win32";
  const exts = isWin
    ? (env?.PATHEXT || ".EXE;.CMD;.BAT;.COM")
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : [""];
  const hasExt = isWin && /\.[a-z0-9]+$/i.test(clean);

  for (const dir of dirs) {
    if (hasExt || !isWin) {
      const candidate = join(dir, clean);
      if (pathExistsFn(candidate)) return true;
    } else {
      for (const ext of exts) {
        const candidate = join(dir, `${clean}${ext}`);
        if (pathExistsFn(candidate)) return true;
      }
      if (pathExistsFn(join(dir, clean))) return true;
    }
  }
  return false;
}

/**
 * Zero-intrusion local AI tool discovery.
 * Only inspects fixed known installation/registration paths or PATH executables;
 * never scans unrelated personal files.
 */
export function detectOnboardingEnvironment({
  connectedShells = [],
  stateSnapshot = null,
  detectEnv = null,
} = {}) {
  const env = detectEnv?.env ?? process.env;
  const userHome = typeof detectEnv?.homeDir === "string" && detectEnv.homeDir.trim()
    ? detectEnv.homeDir.trim()
    : homedir();
  const pathExistsFn = typeof detectEnv?.pathExists === "function" ? detectEnv.pathExists : defaultPathExists;
  const whichFn =
    typeof detectEnv?.which === "function"
      ? detectEnv.which
      : (cmd) => defaultWhich(cmd, env, pathExistsFn);

  const shells = normalizeConnectedShells(
    Array.isArray(detectEnv?.connectedShells) ? detectEnv.connectedShells : connectedShells,
  );
  const hasShell = (matcher) =>
    shells.some((s) => s.connected && matcher(s.hostId.toLowerCase(), s.hostName.toLowerCase()));

  // 1. Antigravity
  const agyConnected = hasShell((id, name) => id.includes("antigravity") || name.includes("antigravity") || name.includes("反重力"));
  const agyPluginReady = pathExistsFn(join(userHome, ".gemini", "config", "plugins", "exoskeleton-shell", "plugin.json"));
  const agyInstalled =
    agyConnected ||
    agyPluginReady ||
    pathExistsFn(join(userHome, ".gemini", "antigravity")) ||
    whichFn("agy");

  // 2. DeepSeek Harness (DSH)
  const dshConnected = hasShell((id, name) => id === "dsh" || id.includes("deepseek") || name.includes("deepseek harness"));
  const localAppData = env?.LOCALAPPDATA || "";
  const dshInstalled =
    dshConnected ||
    pathExistsFn(join(userHome, ".dsh")) ||
    (localAppData ? pathExistsFn(join(localAppData, "DeepSeekHarness")) : false) ||
    whichFn("dsh");

  // 3. Claude Code
  const claudeConnected = hasShell((id, name) => id.includes("claude") || name.includes("claude"));
  const claudeInstalled = claudeConnected || whichFn("claude");

  // 4. Codex CLI
  const codexConnected = hasShell((id, name) => id.includes("codex") || name.includes("codex"));
  const codexInstalled = codexConnected || whichFn("codex");

  // 5. ShellMind LAN mobile companion (reads real kernel slices `mobileCompanion` / `remoteCommander`, with legacy `remote` fallback)
  const mcSlice = stateSnapshot?.mobileCompanion && typeof stateSnapshot.mobileCompanion === "object"
    ? stateSnapshot.mobileCompanion
    : null;
  const rcSlice = stateSnapshot?.remoteCommander && typeof stateSnapshot.remoteCommander === "object"
    ? stateSnapshot.remoteCommander
    : null;
  const knownMobileDevices = Array.isArray(mcSlice?.knownDevices)
    ? mcSlice.knownDevices
    : Array.isArray(rcSlice?.knownDevices)
      ? rcSlice.knownDevices
      : [];
  const mobilePeers = Array.isArray(detectEnv?.mobilePeers)
    ? detectEnv.mobilePeers
    : Array.isArray(stateSnapshot?.remote?.mobilePeers)
      ? stateSnapshot.remote.mobilePeers
      : [];
  const mobileConnected =
    hasShell((id, name) => id.includes("shellmind") || id.includes("mobile") || name.includes("shellmind") || name.includes("手机")) ||
    Boolean(mcSlice?.companionLinkState?.status === "connected" || mcSlice?.mobileDevice?.online) ||
    Boolean(rcSlice?.companionLinkState?.status === "connected" || rcSlice?.mobileDevice?.online) ||
    knownMobileDevices.some((d) => d && d.online === true) ||
    Boolean(stateSnapshot?.remote?.mobileConnected) ||
    mobilePeers.some((p) => p && p.online !== false);
  const mobileDiscovered = mobileConnected || knownMobileDevices.length > 0 || mobilePeers.length > 0;

  const items = [
    {
      id: "antigravity",
      name: "Antigravity（反重力）",
      category: "desktop",
      detected: agyInstalled,
      connected: agyConnected,
      pluginReady: agyPluginReady,
      tier: "L1",
      tierLabel: "L1 原生插件融合",
      statusLabel: agyConnected
        ? "已在线协同"
        : agyPluginReady
          ? "插件已就绪，可直接连入"
          : agyInstalled
            ? "已发现本机安装"
            : "未探测到",
      description: "长任务与工程开发主力，接进来后共享同一份记忆与预览画板",
      actionHint: agyPluginReady
        ? "在反重力中启用 exoskeleton-shell 插件即可实时联动"
        : "安装 shells/antigravity/ 原生薄壳插件即可满血接入",
    },
    {
      id: "dsh",
      name: "DeepSeek Harness",
      category: "desktop",
      detected: dshInstalled,
      connected: dshConnected,
      pluginReady: dshConnected,
      tier: "L1",
      tierLabel: "L1 原生侧栏融合",
      statusLabel: dshConnected ? "已在线协同" : dshInstalled ? "已发现本机安装" : "未探测到",
      description: "日常分析与多任务协作，自动同步过往记录与改动留档",
      actionHint: "通过 shells/dsh/ 原生插件自动发现并挂载到右侧栏",
    },
    {
      id: "claude-code",
      name: "Claude Code",
      category: "cli",
      detected: claudeInstalled,
      connected: claudeConnected,
      pluginReady: false,
      tier: "L2",
      tierLabel: "L2 标准 MCP 接入",
      statusLabel: claudeConnected ? "已在线协同" : claudeInstalled ? "已发现命令行工具" : "未探测到",
      description: "终端代码协作主力，通过轻量 MCP 共享我的记忆与文件预览",
      actionHint: "使用标准 MCP 桥接指向本地外骨骼中枢即可接入",
    },
    {
      id: "codex",
      name: "Codex CLI",
      category: "cli",
      detected: codexInstalled,
      connected: codexConnected,
      pluginReady: false,
      tier: "L2",
      tierLabel: "L2 MCP / L3 CLI 接入",
      statusLabel: codexConnected ? "已在线协同" : codexInstalled ? "已发现命令行工具" : "未探测到",
      description: "命令行自动化助手，支持标准 MCP 或本地 HTTP 原语读写记忆",
      actionHint: "通过 MCP 或参考 shells/ADAPTER_KIT.md 四步完成接入",
    },
    {
      id: "shellmind",
      name: "你的手机（ShellMind）",
      category: "mobile",
      detected: mobileDiscovered,
      connected: mobileConnected,
      pluginReady: mobileConnected,
      tier: "L1",
      tierLabel: "L1 局域网直连",
      statusLabel: mobileConnected
        ? "同局域网在线"
        : mobileDiscovered
          ? "同局域网已发现设备"
          : "扫码即可配对",
      description: "接入后可随手传照片、后台查软件比价、记取件码与远程拍板",
      actionHint: "打开左下角成员条，用手机 ShellMind 扫一扫或输入 6 位码直连",
    },
  ];

  const detectedItems = items.filter((item) => item.detected);
  const connectedItems = items.filter((item) => item.connected);

  let summary = "当前独立运行中，可随时接入本机 AI 工具或手机伴侣。";
  if (detectedItems.length > 0 && connectedItems.length > 0) {
    summary = `已在本机发现 ${detectedItems.length} 个常用工具，其中 ${connectedItems.length} 个正在实时协同。`;
  } else if (detectedItems.length > 0) {
    summary = `已在本机自动发现 ${detectedItems.length} 个常用工具，不用填端口，按需点选即可连成同一套记忆。`;
  }

  return {
    ok: true,
    detectedAt: new Date().toISOString(),
    summary,
    totalDetected: detectedItems.length,
    totalConnected: connectedItems.length,
    items,
  };
}

async function runGit(cwd, args, extraEnv = {}) {
  const result = await execFileAsync("git", args, {
    cwd,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
      ...extraEnv,
    },
  });
  return {
    stdout: String(result.stdout || ""),
    stderr: String(result.stderr || ""),
  };
}

async function inspectGitWorkspace(workspaceDir) {
  const dir = typeof workspaceDir === "string" && workspaceDir.trim() ? resolve(workspaceDir.trim()) : "";
  if (!dir) return { isGitRepo: false, dir: "", clean: false, dirtyCount: 0, dirtyFiles: [], hasHead: false };
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      return { isGitRepo: false, dir, clean: false, dirtyCount: 0, dirtyFiles: [], hasHead: false };
    }
    const check = await runGit(dir, ["rev-parse", "--is-inside-work-tree"]);
    if (check.stdout.trim() !== "true") {
      return { isGitRepo: false, dir, clean: false, dirtyCount: 0, dirtyFiles: [], hasHead: false };
    }
    let hasHead = false;
    try {
      await runGit(dir, ["rev-parse", "--verify", "HEAD"]);
      hasHead = true;
    } catch {
      hasHead = false;
    }
    const status = await runGit(dir, ["status", "--porcelain"]);
    const rawLines = status.stdout
      .split(/\r?\n/)
      .map((line) => line.replace(/\r$/, ""))
      .filter((line) => line.trim().length > 0);
    const dirtyFiles = rawLines.slice(0, 12).map((line) => {
      const payload = line.length > 3 ? line.slice(3).trim() : line.trim();
      const arrow = payload.lastIndexOf(" -> ");
      return arrow >= 0 ? payload.slice(arrow + 4).trim() : payload;
    });
    return {
      isGitRepo: true,
      dir,
      clean: rawLines.length === 0,
      dirtyCount: rawLines.length,
      dirtyFiles,
      hasHead,
    };
  } catch {
    return { isGitRepo: false, dir, clean: false, dirtyCount: 0, dirtyFiles: [], hasHead: false };
  }
}

function parseGitShortstatFiles(line) {
  const m = String(line || "").match(/(\d+)\s+files?\s+changed/i);
  return m ? Number(m[1]) : 0;
}

async function listUndoCommits(workspaceDir) {
  const info = await inspectGitWorkspace(workspaceDir);
  if (!info.isGitRepo) {
    const snapshots = listLocalSnapshots(info.dir);
    const hasSnaps = snapshots.length > 0;
    return {
      ok: true,
      isGitRepo: false,
      backupMode: "local_snapshot",
      workspaceDir: info.dir,
      clean: true,
      dirtyCount: 0,
      dirtyFiles: [],
      canUndo: hasSnaps,
      undoKind: hasSnaps ? "local_snapshot" : "none",
      commits: [],
      snapshots,
      message: hasSnaps
        ? `已为普通文件夹留存 ${snapshots.length} 份本地轻量备份，随时可无损撤回上一版。`
        : "本地轻量备份已就绪：普通文件夹无需 Git，改文件前拍快照留底后即可随时撤回上一版。",
    };
  }
  let stdout = "";
  try {
    const res = await runGit(info.dir, [
      "log",
      "-n",
      "10",
      "--date=iso-strict",
      "--pretty=format:__EXO_COMMIT__%x1f%H%x1f%h%x1f%s%x1f%aI%x1f%an%x1f%P",
      "--shortstat",
    ]);
    stdout = res.stdout;
  } catch {
    return {
      ok: true,
      isGitRepo: true,
      snapshots: listLocalSnapshots(info.dir).filter((s) => s.files.length > 0),
      workspaceDir: info.dir,
      clean: info.clean,
      dirtyCount: info.dirtyCount,
      dirtyFiles: info.dirtyFiles,
      canUndo: false,
      undoKind: "none",
      commits: [],
      message: "当前仓库还没有可撤回的历史改动记录。",
    };
  }

  const commits = [];
  let current = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("__EXO_COMMIT__\x1f")) {
      if (current) commits.push(current);
      const parts = line.split("\x1f");
      const parents = (parts[6] || "").trim().split(/\s+/).filter(Boolean);
      const isMerge = parents.length > 1;
      const isRoot = parents.length === 0;
      current = {
        hash: parts[1] || "",
        shortHash: parts[2] || "",
        title: parts[3] || "(无标题改动)",
        at: parts[4] || "",
        author: parts[5] || "",
        filesChanged: 0,
        isMerge,
        isRoot,
        canRevert: !isMerge && !isRoot,
      };
    } else if (current && /files?\s+changed/i.test(line)) {
      current.filesChanged = parseGitShortstatFiles(line);
    }
  }
  if (current) commits.push(current);

  const hasDirty = info.dirtyCount > 0;
  const hasRevertableCommit = commits.some((c) => c.canRevert);
  const canUndo = hasDirty ? info.hasHead : hasRevertableCommit;
  const undoKind = hasDirty ? (info.hasHead ? "worktree_dirty" : "none") : (hasRevertableCommit ? "commit_revert" : "none");

  return {
    ok: true,
    isGitRepo: true,
    snapshots: listLocalSnapshots(info.dir).filter((s) => s.files.length > 0),
    workspaceDir: info.dir,
    clean: info.clean,
    dirtyCount: info.dirtyCount,
    dirtyFiles: info.dirtyFiles,
    canUndo,
    undoKind,
    commits,
    message: hasDirty
      ? info.hasHead
        ? `当前有 ${info.dirtyCount} 处未提交改动，可一键将改动安全收进本地暂存备份（git stash）并还原工作区，随时可找回。`
        : `当前有 ${info.dirtyCount} 处未提交改动，但仓库尚未建立初始提交，暂不支持自动暂存撤回。`
      : hasRevertableCommit
        ? `已就绪，可安全撤回最近 ${commits.length} 条记录中的任意改动。`
        : "当前仓库还没有可撤回的历史改动记录。",
  };
}

async function performGitRevert(workspaceDir, hash, opts = {}) {
  const cleanHash = typeof hash === "string" ? hash.trim() : "";
  const mode = typeof opts?.mode === "string" ? opts.mode.trim().toLowerCase() : "";
  const info = await inspectGitWorkspace(workspaceDir);
  // An explicit file restore must never fall through to a whole-worktree stash.
  if (info.isGitRepo && (mode === "local_snapshot" || opts?.snapshotId != null)) {
    const id = typeof opts.snapshotId === "string" ? opts.snapshotId.trim() : "";
    if ((mode && mode !== "local_snapshot") || (id && cleanHash && id !== cleanHash)) {
      return { status: 400, body: { ok: false, code: "SNAPSHOT_CONFLICT", error: "文件快照与 Git 撤回参数冲突。" } };
    }
    const chosen = id || cleanHash;
    if (!chosen || !listLocalSnapshots(info.dir).some((s) => s.snapshotId === chosen && s.files.length)) {
      return { status: 404, body: { ok: false, code: "SNAPSHOT_NOT_FOUND", error: "请指定本项目中有效的文件备份编号。" } };
    }
    return restoreLocalSnapshot(info.dir, chosen);
  }
  if (!info.isGitRepo) {
    const targetSnapId = (typeof opts?.snapshotId === "string" && opts.snapshotId.trim())
      ? opts.snapshotId.trim()
      : cleanHash;
    const snaps = listLocalSnapshots(info.dir);
    const latestValid = snaps.find((s) => Array.isArray(s.files) && s.files.length > 0) || snaps[0];
    const chosen = targetSnapId || (latestValid ? latestValid.snapshotId : "");
    if (chosen) {
      return restoreLocalSnapshot(info.dir, chosen);
    }
    return {
      status: 400,
      body: {
        ok: false,
        code: "NO_LOCAL_SNAPSHOT",
        error: "当前普通文件夹还没有已保存的本地备份快照，改文件前留底后即可一键撤回。",
      },
    };
  }

  // Safe worktree_dirty undo: stash all uncommitted changes (including untracked files) with zero data loss.
  if (mode === "worktree_dirty" || (!cleanHash && info.dirtyCount > 0)) {
    if (info.dirtyCount === 0) {
      return {
        status: 400,
        body: { ok: false, code: "WORKTREE_CLEAN", error: "当前工作区已是干净状态，没有需要撤销的未提交改动。" },
      };
    }
    if (!info.hasHead) {
      return {
        status: 400,
        body: { ok: false, code: "NO_INITIAL_COMMIT", error: "当前仓库尚未建立初始提交，暂无法通过本地暂存撤回改动。" },
      };
    }
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const stashMessage = `exoskeleton-auto-backup-${ts}`;
    try {
      await runGit(info.dir, [...GIT_IDENTITY_ARGS, "stash", "push", "-u", "-m", stashMessage]);
      let stashRef = "stash@{0}";
      try {
        const listRes = await runGit(info.dir, ["stash", "list", "-n", "1", "--format=%gd"]);
        if (listRes.stdout.trim()) stashRef = listRes.stdout.trim();
      } catch { /* keep default stash@{0} */ }
      return {
        status: 200,
        body: {
          ok: true,
          undoKind: "worktree_dirty",
          stashRef,
          stashMessage,
          dirtyCount: info.dirtyCount,
          dirtyFiles: info.dirtyFiles,
          message: `已将 ${info.dirtyCount} 处未提交改动安全备份到本地暂存（${stashMessage}），工作区已恢复干净，随时可用 git stash pop 找回。`,
        },
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        status: 500,
        body: {
          ok: false,
          code: "STASH_FAILED",
          error: "自动备份并撤回未提交改动失败，工作区文件保持原样。",
          detail,
        },
      };
    }
  }

  if (!GIT_COMMIT_HASH_RE.test(cleanHash)) {
    return { status: 400, body: { ok: false, code: "INVALID_HASH", error: "请提供有效的改动记录编号（commit hash）。" } };
  }
  if (!info.clean) {
    return {
      status: 409,
      body: {
        ok: false,
        code: "DIRTY_WORKTREE",
        dirtyCount: info.dirtyCount,
        dirtyFiles: info.dirtyFiles,
        error: `当前工作区有 ${info.dirtyCount} 处未保存的改动。请先一键撤销未提交改动（安全备份至本地暂存）或提交后再撤回历史记录。`,
      },
    };
  }

  // Verify the commit exists and check whether it is a merge/root commit.
  let fullHash = "";
  let parents = [];
  let title = "";
  try {
    const verify = await runGit(info.dir, ["rev-parse", "--verify", `${cleanHash}^{commit}`]);
    fullHash = verify.stdout.trim();
    const meta = await runGit(info.dir, ["show", "-s", "--format=%P%x1f%s", fullHash]);
    const [rawParents, rawTitle] = meta.stdout.trim().split("\x1f");
    parents = (rawParents || "").trim().split(/\s+/).filter(Boolean);
    title = rawTitle || "";
  } catch {
    return {
      status: 404,
      body: { ok: false, code: "COMMIT_NOT_FOUND", error: "找不到对应的历史改动记录，请刷新列表后重试。" },
    };
  }

  if (parents.length > 1) {
    return {
      status: 400,
      body: { ok: false, code: "MERGE_COMMIT", error: "合并记录暂不支持一键自动撤回，避免引发分叉冲突。" },
    };
  }
  if (parents.length === 0) {
    return {
      status: 400,
      body: { ok: false, code: "ROOT_COMMIT", error: "这是仓库的初始建档记录，不能直接撤回。" },
    };
  }

  try {
    await runGit(info.dir, [...GIT_IDENTITY_ARGS, "revert", "--no-edit", fullHash]);
    const head = await runGit(info.dir, ["rev-parse", "--short", "HEAD"]);
    const newCommitHash = head.stdout.trim();
    return {
      status: 200,
      body: {
        ok: true,
        undoKind: "commit_revert",
        revertedHash: fullHash,
        revertedShortHash: fullHash.slice(0, 7),
        revertedTitle: title,
        newCommitHash,
        message: `已无损撤回「${title || fullHash.slice(0, 7)}」，并生成可再次恢复的新记录 ${newCommitHash}。`,
      },
    };
  } catch (err) {
    try {
      await runGit(info.dir, ["revert", "--abort"]);
    } catch { /* ignore abort failure */ }
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 409,
      body: {
        ok: false,
        code: "REVERT_CONFLICT",
        error: "该改动与后续修改存在文件冲突，已自动中止撤回并保持原样，未改动任何文件。",
        detail,
      },
    };
  }
}

/**
 * Mount real-time vitals, onboarding auto-detection, and safe Git undo routes onto WebServer.
 *
 * @param {{ register: (route: { kind: "exact" | "prefix"; path: string; auth?: string; handler: Function }) => () => void }} webServer
 * @param {{
 *   startedAtMs?: number;
 *   getPort?: () => number;
 *   getConnectedShells?: () => Array<Record<string, unknown>>;
 *   getStateSnapshot?: () => Record<string, unknown> | Promise<Record<string, unknown>>;
 *   workspaceDir?: string | (() => string);
 *   getWorkspaceDir?: () => string;
 *   checkAccess?: (req: unknown) => { ok: boolean; status: number; error: string };
 *   detectEnv?: Record<string, unknown>;
 *   runProbeFn?: (port: number) => Promise<{ at?: string; ms: number; ok: boolean; statusCode?: number; target?: string; error?: string }>;
 * }} [opts]
 * @returns {() => void} disposer function that unregisters all mounted routes
 */
export function mountVitalsRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountVitalsRoutes requires a WebServer with .register()");
  }

  const startedAtMs =
    typeof opts.startedAtMs === "number" && Number.isFinite(opts.startedAtMs)
      ? opts.startedAtMs
      : Date.now();
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : defaultCheckLocalAccess;
  const resolvePort = () => {
    try {
      const p = typeof opts.getPort === "function" ? opts.getPort() : 0;
      return typeof p === "number" && Number.isInteger(p) && p >= 0 ? p : 0;
    } catch {
      return 0;
    }
  };
  const resolveShells = () => {
    try {
      const raw = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells() : [];
      return normalizeConnectedShells(raw);
    } catch {
      return [];
    }
  };
  const resolveWorkspaceDir = (requestedWs) => {
    const cleanReq = typeof requestedWs === "string" ? requestedWs.trim() : "";
    if (cleanReq) {
      if (typeof opts.resolveExplicitWorkspace === "function") {
        return opts.resolveExplicitWorkspace(cleanReq);
      }
      const abs = resolve(cleanReq);
      if (!existsSync(abs) || !statSync(abs).isDirectory()) {
        const err = new Error(`工作区目录不存在或不是有效目录：${cleanReq}`);
        err.status = 400;
        throw err;
      }
      return abs;
    }
    try {
      if (typeof opts.getWorkspaceDir === "function") return String(opts.getWorkspaceDir() || "");
      if (typeof opts.workspaceDir === "function") return String(opts.workspaceDir() || "");
      return typeof opts.workspaceDir === "string" ? opts.workspaceDir : "";
    } catch {
      return "";
    }
  };
  const readQueryWorkspace = (req) => {
    try { return new URL(req?.url || "/", "http://127.0.0.1").searchParams.get("workspaceDir")?.trim() || ""; }
    catch { return ""; }
  };
  const readStateSnapshot = async () => {
    if (typeof opts.getStateSnapshot !== "function") return { snap: null, failed: false };
    try {
      const snap = await opts.getStateSnapshot();
      return { snap: snap && typeof snap === "object" ? snap : null, failed: false };
    } catch {
      return { snap: null, failed: true };
    }
  };

  const latencyHistory = [];
  const internalEvents = [];
  const telemetry = {
    available: false,
    dayKey: new Date().toISOString().slice(0, 10),
    currentContextTokens: null,
    sessionTotalTokens: 0,
    todayTotalTokens: 0,
    cacheReadTokens: 0,
    newInputTokens: 0,
    outputTokens: 0,
    explicitCacheHitRate: null,
    callCount: 0,
    stepCount: 0,
    sources: new Set(),
    updatedAt: null,
  };

  function pushInternalEvent(title, detail = "", kind = "info") {
    const at = new Date().toISOString();
    internalEvents.unshift({
      id: `vital-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      detail,
      at,
      kind,
    });
    if (internalEvents.length > MAX_INTERNAL_EVENTS) {
      internalEvents.length = MAX_INTERNAL_EVENTS;
    }
  }

  function resetTelemetryDayIfNeeded() {
    const today = new Date().toISOString().slice(0, 10);
    if (telemetry.dayKey !== today) {
      telemetry.dayKey = today;
      telemetry.todayTotalTokens = 0;
    }
  }

  function buildTokenStats(stateSnap) {
    resetTelemetryDayIfNeeded();
    if (telemetry.available) {
      const cacheDenom = telemetry.cacheReadTokens + telemetry.newInputTokens;
      const cacheHitRate =
        telemetry.explicitCacheHitRate !== null
          ? telemetry.explicitCacheHitRate
          : cacheDenom > 0
            ? Math.round((telemetry.cacheReadTokens / cacheDenom) * 1000) / 10
            : null;
      return {
        available: true,
        currentContextTokens: telemetry.currentContextTokens,
        sessionTotalTokens: telemetry.sessionTotalTokens,
        todayTotalTokens: telemetry.todayTotalTokens,
        cacheReadTokens: telemetry.cacheReadTokens,
        newInputTokens: telemetry.newInputTokens,
        outputTokens: telemetry.outputTokens,
        cacheHitRate,
        callCount: telemetry.callCount,
        sources: [...telemetry.sources].sort(),
        updatedAt: telemetry.updatedAt,
        message: "",
      };
    }
    const fromState = extractStateTokenTelemetry(stateSnap);
    if (fromState) return fromState;
    return {
      available: false,
      currentContextTokens: null,
      sessionTotalTokens: null,
      todayTotalTokens: null,
      cacheReadTokens: null,
      newInputTokens: null,
      outputTokens: null,
      cacheHitRate: null,
      callCount: 0,
      sources: [],
      updatedAt: null,
      message: "等待客户端上报",
    };
  }

  async function buildVitalsPayload() {
    const { snap, failed: stateFailed } = await readStateSnapshot();
    const connectedShells = resolveShells();
    const activeTasksCount = countActiveTasks(snap);
    const pendingApprovalsCount = Array.isArray(snap?.pendingApprovals) ? snap.pendingApprovals.length : 0;
    const lastProbe = latencyHistory.length > 0 ? latencyHistory[latencyHistory.length - 1] : null;
    const isDegraded = stateFailed || Boolean(lastProbe && !lastProbe.ok);
    const status = isDegraded ? "degraded" : activeTasksCount > 0 ? "active" : "idle";

    const mergedEvents = [...internalEvents, ...extractEventsFromState(snap)]
      .sort((a, b) => {
        const ta = a.at ? Date.parse(a.at) : 0;
        const tb = b.at ? Date.parse(b.at) : 0;
        return tb - ta;
      })
      .slice(0, MAX_RECENT_EVENTS);

    const latestEventAt = mergedEvents[0]?.at || telemetry.updatedAt || null;
    const lastActionAgoSec =
      latestEventAt && Number.isFinite(Date.parse(latestEventAt))
        ? Math.max(0, Math.round((Date.now() - Date.parse(latestEventAt)) / 1000))
        : null;

    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      status,
      uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
      memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      port: resolvePort(),
      connectedShells,
      activeTasksCount,
      pendingApprovalsCount,
      latencyHistory: latencyHistory.slice(),
      latencySummary: computeLatencySummary(latencyHistory),
      tokenStats: buildTokenStats(snap),
      heartbeat: {
        stepCount: telemetry.stepCount > 0 ? telemetry.stepCount : mergedEvents.length,
        lastActionAt: latestEventAt,
        lastActionAgoSec,
        source: connectedShells.length > 0 ? connectedShells.map((s) => s.hostName).join(" · ") : "本地中枢",
      },
      recentEvents: mergedEvents,
      ...(typeof opts.getResourceSnapshot === "function" ? { resources: opts.getResourceSnapshot() } : {}),
    };
  }

  async function executeProbe() {
    const port = resolvePort();
    let rawSample;
    if (typeof opts.runProbeFn === "function") {
      try {
        const res = await opts.runProbeFn(port);
        const target = typeof res?.target === "string" && res.target.trim() ? res.target.trim() : "local-daemon";
        const selfProbe = res?.selfProbe !== undefined ? Boolean(res.selfProbe) : target === "local-daemon";
        rawSample = {
          at: toIsoDate(res?.at) || new Date().toISOString(),
          ms: typeof res?.ms === "number" && Number.isFinite(res.ms) && res.ms >= 0 ? Math.round(res.ms * 10) / 10 : 0,
          ok: Boolean(res?.ok),
          statusCode: typeof res?.statusCode === "number" ? res.statusCode : res?.ok ? 200 : 0,
          target,
          selfProbe,
          probeScope: selfProbe ? "local_self" : "external",
          ...(res?.error ? { error: String(res.error) } : {}),
        };
      } catch (err) {
        rawSample = {
          at: new Date().toISOString(),
          ms: 0,
          ok: false,
          statusCode: 0,
          target: "local-daemon",
          selfProbe: true,
          probeScope: "local_self",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    } else {
      rawSample = await defaultLoopbackProbe(port);
    }

    latencyHistory.push(rawSample);
    if (latencyHistory.length > MAX_LATENCY_SAMPLES) {
      latencyHistory.splice(0, latencyHistory.length - MAX_LATENCY_SAMPLES);
    }
    pushInternalEvent(
      rawSample.ok
        ? (rawSample.selfProbe ? "本地回环自检正常" : "外部链路探活正常")
        : (rawSample.selfProbe ? "本地回环自检异常" : "外部链路探活异常"),
      rawSample.ok ? `往返耗时 ${rawSample.ms} ms` : (rawSample.error || "连接未响应"),
      rawSample.ok ? "ok" : "error",
    );
    return rawSample;
  }

  const disposers = [];

  // 1. GET /api/exoskeleton/vitals
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/vitals",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, await buildVitalsPayload());
      },
    }),
  );

  // 2. POST /api/exoskeleton/vitals/probe
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/vitals/probe",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        const sample = await executeProbe();
        const vitals = await buildVitalsPayload();
        sendJson(res, 200, {
          ok: true,
          sample,
          latencyHistory: vitals.latencyHistory,
          latencySummary: vitals.latencySummary,
          vitals,
        });
      },
    }),
  );

  // 3. POST /api/exoskeleton/vitals/telemetry
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/vitals/telemetry",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }

        // A short-lived binding check is not telemetry, activity or a turn.
        // It cannot inject parameters into the ordinary callback or increment usage.
        if (typeof body?.hookEvent==="string" && body.hookEvent.trim().toLowerCase()==="pretooluse") {
          if (!isLoopbackAddress(req.socket?.remoteAddress) || !defaultCheckLocalAccess(req).ok) {
            sendJson(res,403,{ok:false,reason:"local_only"});return;
          }
          if (!validActiveSource(body)) {
            sendJson(res,400,{ok:false,reason:"invalid_reference"});return;
          }
          let state="unverified";
          try { state=metadataAvailability(opts.observeHistory?.(body)).state; } catch { /* optional registration */ }
          const ok=state==="registered";
          sendJson(res,ok?200:409,{ok,historyBinding:{state}});
          return;
        }
        resetTelemetryDayIfNeeded();
        const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : "shell";
        const ctxTokens = finiteNonNeg(body.currentContextTokens ?? body.contextTokens);
        const inputTokens = finiteNonNeg(body.newInputTokens ?? body.inputTokens);
        const cacheReadTokens = finiteNonNeg(body.cacheReadTokens ?? body.cachedTokens);
        const outputTokens = finiteNonNeg(body.outputTokens);
        const totalDelta = finiteNonNeg(body.totalTokens);
        const explicitRate = finiteNonNeg(body.cacheHitRate);
        const callsDelta = finiteNonNeg(body.calls ?? body.callCount);
        const step = finiteNonNeg(body.step ?? body.stepCount);

        let acceptedMetric = false;
        if (ctxTokens !== null) {
          telemetry.currentContextTokens = ctxTokens;
          acceptedMetric = true;
        }
        if (cacheReadTokens !== null) {
          telemetry.cacheReadTokens += cacheReadTokens;
          acceptedMetric = true;
        }
        if (inputTokens !== null) {
          telemetry.newInputTokens += inputTokens;
          acceptedMetric = true;
        }
        if (outputTokens !== null) {
          telemetry.outputTokens += outputTokens;
          acceptedMetric = true;
        }
        const computedDelta =
          totalDelta !== null
            ? totalDelta
            : (cacheReadTokens ?? 0) + (inputTokens ?? 0) + (outputTokens ?? 0);
        if (computedDelta > 0) {
          telemetry.sessionTotalTokens += computedDelta;
          telemetry.todayTotalTokens += computedDelta;
          acceptedMetric = true;
        }
        if (explicitRate !== null) {
          telemetry.explicitCacheHitRate = Math.min(100, Math.round(explicitRate * 10) / 10);
          acceptedMetric = true;
        }
        if (callsDelta !== null && callsDelta > 0) {
          telemetry.callCount += Math.floor(callsDelta);
        } else if (acceptedMetric) {
          telemetry.callCount += 1;
        }
        if (step !== null && step > telemetry.stepCount) {
          telemetry.stepCount = Math.floor(step);
        }

        if (acceptedMetric) {
          telemetry.available = true;
          telemetry.sources.add(source);
          telemetry.updatedAt = new Date().toISOString();
        }
        if (body.event && typeof body.event === "object" && typeof body.event.title === "string" && body.event.title.trim()) {
          pushInternalEvent(
            body.event.title.trim(),
            typeof body.event.detail === "string" ? body.event.detail.trim() : "",
            typeof body.event.kind === "string" ? body.event.kind.trim() : "info",
          );
        }

        let historyBinding;
        if (source === "antigravity" && typeof opts.observeHistory === "function") {
          try {
            const ref=body.historyRef;
            const data=opts.observeHistory({
              conversationId: typeof body.conversationId === "string" ? body.conversationId.trim() : "",
              hookEvent: typeof body.hookEvent === "string" ? body.hookEvent.trim() : "",
              cwd: typeof body.cwd === "string" ? body.cwd.trim() : "",
              ...(Object.hasOwn(body,"historyNotice") ? {historyNotice:
                ["transcript_missing","transcript_mismatch","workspace_uncertain"].includes(body.historyNotice)
                  ? body.historyNotice : "invalid_reference"} : {}),
              historyRef: ref && typeof ref === "object" && !Array.isArray(ref) &&
                Object.keys(ref).length===3 && ["product","sessionId","workspaceDir"].every(k=>
                  typeof ref[k]==="string" && ref[k].length<=4096)
                ? {product:ref.product,sessionId:ref.sessionId,workspaceDir:ref.workspaceDir}
                : ref===undefined ? null : {},
            });
            historyBinding={state:metadataAvailability(data).state};
          } catch { historyBinding={state:"unverified"}; }
        }
        if (typeof opts.onTelemetry === "function") {
          try {
            const rawStepIdx = finiteNonNeg(body.stepIdx ?? body.step_idx ?? body.stepIndex ?? body.step_index);
            const rawInvNum = finiteNonNeg(body.invocationNum ?? body.invocation_num);
            opts.onTelemetry({
              source,
              step: step !== null ? Math.floor(step) : telemetry.stepCount,
              hookEvent: typeof body.hookEvent === "string" ? body.hookEvent.trim() : "",
              fullyIdle: typeof body.fullyIdle === "boolean" ? body.fullyIdle : null,
              stepIdx: rawStepIdx !== null ? Math.floor(rawStepIdx) : null,
              invocationNum: rawInvNum !== null ? Math.floor(rawInvNum) : null,
              toolName: typeof body.toolName === "string" ? body.toolName.trim().slice(0, 80) : "",
              terminationReason: typeof body.terminationReason === "string" ? body.terminationReason.trim() : "",
              hasError: body.hasError === true,
              error: typeof body.error === "string" ? body.error.trim().slice(0, 240) : "",
              conversationId: typeof body.conversationId === "string" ? body.conversationId.trim() : "",
              modelName: typeof body.modelName === "string" ? body.modelName.trim() : "",
              cwd: typeof body.cwd === "string" ? body.cwd.trim() : "",
              historyRef: source === "antigravity" && body.historyRef && typeof body.historyRef === "object" &&
                !Array.isArray(body.historyRef) && ["product","sessionId","workspaceDir"].every(k =>
                  typeof body.historyRef[k] === "string" && body.historyRef[k].length <= 4096) &&
                Object.keys(body.historyRef).length === 3 ? {
                  product: body.historyRef.product, sessionId: body.historyRef.sessionId, workspaceDir: body.historyRef.workspaceDir,
                } : null,
              agyChannel: body.agyChannel && typeof body.agyChannel === "object" && !Array.isArray(body.agyChannel) ? body.agyChannel : null,
              event: body.event && typeof body.event === "object" ? body.event : null,
              acceptedMetric,
            });
          } catch { /* isolate surface hook error */ }
        }

        const { snap } = await readStateSnapshot();
        const isRejectedUnverifiedNotice = !acceptedMetric && Object.hasOwn(body, "historyNotice");
        const resourceNotice = !isRejectedUnverifiedNotice && typeof opts.getResourcePressureNotice === "function" && body.hookEvent === "PreInvocation"
          ? String(opts.getResourcePressureNotice() || "").trim()
          : "";
        sendJson(res, 200, {
          ok: true,
          accepted: acceptedMetric,
          ...(historyBinding?{historyBinding}:{}),
          ...(resourceNotice ? { resourceNotice } : {}),
          tokenStats: buildTokenStats(snap),
        });
      },
    }),
  );

  // 4. GET /api/exoskeleton/onboarding/detect
  const onboardingInTest = Boolean(
    process.env?.VITEST
    || String(process.env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || process.env?.NODE_TEST_CONTEXT,
  );
  let onboardingCache = { at: 0, sig: "", value: null };
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/onboarding/detect",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        const shells = resolveShells();
        const sig = shells.map((s) => `${s?.hostId}:${s?.connected !== false}`).sort().join("|");
        const now = Date.now();
        if (!onboardingInTest && !opts.detectEnv && onboardingCache.value && onboardingCache.sig === sig && now - onboardingCache.at < 5000) {
          sendJson(res, 200, onboardingCache.value);
          return;
        }
        const { snap } = await readStateSnapshot();
        const result = detectOnboardingEnvironment({
          connectedShells: shells,
          stateSnapshot: snap,
          detectEnv: opts.detectEnv || null,
        });
        if (!onboardingInTest && !opts.detectEnv) {
          onboardingCache = { at: Date.now(), sig, value: result };
        }
        sendJson(res, 200, result);
      },
    }),
  );

  // 5. GET /api/exoskeleton/undo/list
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/undo/list",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        let wsDir = "";
        try {
          wsDir = resolveWorkspaceDir(readQueryWorkspace(req));
        } catch (err) {
          sendJson(res, err?.status || 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        sendJson(res, 200, await listUndoCommits(wsDir));
      },
    }),
  );

  // 6. POST /api/exoskeleton/undo/revert
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/undo/revert",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        let wsDir = "";
        try {
          const explicitWs = typeof body.workspaceDir === "string" && body.workspaceDir.trim()
            ? body.workspaceDir.trim()
            : readQueryWorkspace(req);
          wsDir = resolveWorkspaceDir(explicitWs);
        } catch (err) {
          sendJson(res, err?.status || 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const runRevert = async () => {
          const outcome = await performGitRevert(wsDir, body.hash, {
            mode: body.mode,
            snapshotId: body.snapshotId,
          });
          if (outcome.body?.ok) {
            pushInternalEvent(
              "已执行一键撤回",
              outcome.body.undoKind === "local_snapshot"
                ? (outcome.body.message || `已从本地备份恢复 ${outcome.body.restoredSnapshotId}`)
                : outcome.body.undoKind === "worktree_dirty"
                  ? `已将 ${outcome.body.dirtyCount} 处未提交改动备份至 ${outcome.body.stashRef || "本地暂存"}`
                  : `撤回 ${outcome.body.revertedShortHash} · 新记录 ${outcome.body.newCommitHash}`,
              "ok",
            );
            if (typeof opts.onUndoSuccess === "function") {
              try { opts.onUndoSuccess(outcome.body); } catch { /* isolate */ }
            }
          }
          return { ...outcome.body, status: outcome.status };
        };
        if (opts.writeIdempotency && body.requestId !== undefined) {
          const guarded = await opts.writeIdempotency.execute({
            requestId: body.requestId,
            opKey: "undo.revert",
            scopeKey: wsDir,
            payload: {
              hash: body.hash || "",
              mode: body.mode || "",
              snapshotId: body.snapshotId || "",
            },
            run: runRevert,
          });
          if (!guarded.ok) {
            const failBody = guarded.result && typeof guarded.result === "object"
              ? { ...guarded.result, ok: false, ...(guarded.reason ? { reason: guarded.reason } : {}), ...(guarded.requestId ? { requestId: guarded.requestId } : {}) }
              : { ok: false, error: guarded.error, ...(guarded.reason ? { reason: guarded.reason } : {}), ...(guarded.requestId ? { requestId: guarded.requestId } : {}) };
            sendJson(res, guarded.status || 400, failBody);
            return;
          }
          const { status: _s, ...cleanBody } = guarded.result || {};
          sendJson(res, 200, {
            ...cleanBody,
            requestId: guarded.requestId,
            ...(guarded.replay ? { replay: true } : {}),
          });
          return;
        }
        const rawOut = await runRevert();
        const { status: outStatus, ...rawBody } = rawOut;
        sendJson(res, outStatus || 200, rawBody);
      },
    }),
  );

  // 6b. POST /api/exoskeleton/undo/snapshot — lightweight pre-edit local backup (supports explicit files or zero-arg workspace snapshot)
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/undo/snapshot",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        let wsDir = "";
        try {
          const explicitWs = typeof body.workspaceDir === "string" && body.workspaceDir.trim()
            ? body.workspaceDir.trim()
            : readQueryWorkspace(req);
          wsDir = resolveWorkspaceDir(explicitWs);
        } catch (err) {
          sendJson(res, err?.status || 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const explicitFiles = Array.isArray(body.files)
          ? body.files.filter((x) => typeof x === "string" && x.trim())
          : (typeof body.filePath === "string" && body.filePath.trim()
            ? [body.filePath.trim()]
            : (typeof body.file === "string" && body.file.trim() ? [body.file.trim()] : []));
        const label = typeof body.label === "string" && body.label.trim()
          ? body.label.trim()
          : (typeof body.note === "string" ? body.note.trim() : "");

        const runSnapshot = async () => {
          let captured = null;
          const sendSnap = (_res, status, data) => { captured = { ...(data && typeof data === "object" ? data : { data }), status }; };
          await (async (sendJson) => {
        if (explicitFiles.length > 0) {
          const snapRes = captureLocalFileSnapshot(wsDir, explicitFiles, { label });
          if (!snapRes.ok) {
            sendJson(res, 400, snapRes);
            return;
          }
          pushInternalEvent("已拍下本地备份快照", snapRes.snapshot.label, "ok");
          sendJson(res, 200, {
            ...snapRes,
            backupMode: "local_snapshot",
            message: `已为 ${snapRes.snapshot.filesChanged} 个文件拍下修改前备份快照（${snapRes.snapshot.snapshotId}）。`,
          });
          return;
        }

        // Zero-arg one-click backup: non-destructive snapshot for both Git repos and plain folders
        const gitInfo = await inspectGitWorkspace(wsDir);
        if (gitInfo.isGitRepo) {
          let stashCommit = "";
          let headShort = "";
          if (gitInfo.hasHead) {
            try {
              const headRes = await runGit(wsDir, ["rev-parse", "--short", "HEAD"]);
              headShort = headRes.stdout.trim();
            } catch { /* ignore */ }
            if (gitInfo.dirtyCount > 0) {
              try {
                const stashRes = await runGit(wsDir, [...GIT_IDENTITY_ARGS, "stash", "create", label || "exoskeleton-quick-snapshot"]);
                stashCommit = stashRes.stdout.trim();
              } catch { /* ignore */ }
            }
          }
          // Also capture modified/untracked regular files (<=30 files, <=5MB) non-destructively when dirty
          let dirtyRegularFiles = [];
          if (gitInfo.dirtyCount > 0) {
            try {
              const st = await runGit(wsDir, ["status", "--porcelain", "-uall"]);
              const rels = st.stdout
                .split(/\r?\n/)
                .map((l) => l.replace(/\r$/, ""))
                .filter((l) => l.trim().length > 3)
                .map((l) => {
                  const p = l.slice(3).trim().replace(/^"|"$/g, "");
                  const arrow = p.lastIndexOf(" -> ");
                  return arrow >= 0 ? p.slice(arrow + 4).trim() : p;
                });
              let bytes = 0;
              for (const rel of rels) {
                if (dirtyRegularFiles.length >= 30) break;
                const abs = resolve(wsDir, rel);
                try {
                  const stf = statSync(abs);
                  if (!stf.isFile() || bytes + stf.size > 5 * 1024 * 1024) continue;
                  bytes += stf.size;
                  dirtyRegularFiles.push(rel);
                } catch { /* deleted or unreadable */ }
              }
            } catch { /* ignore */ }
          }
          if (dirtyRegularFiles.length > 0) {
            const fileSnap = captureLocalFileSnapshot(wsDir, dirtyRegularFiles, {
              label: label || `当前工作区备份（${dirtyRegularFiles.length} 处未提交改动${stashCommit ? ` · 编号 ${stashCommit.slice(0, 7)}` : ""}）`,
            });
            if (fileSnap.ok) {
              const snapshot = {
                ...fileSnap.snapshot,
                backupMode: "git_snapshot",
                ...(stashCommit ? { stashCommit } : {}),
                ...(headShort ? { headShort } : {}),
                dirtyCount: gitInfo.dirtyCount,
              };
              pushInternalEvent("已创建工作区备份", snapshot.label, "ok");
              sendJson(res, 200, {
                ok: true,
                autoScanned: true,
                backupMode: "git_snapshot",
                isGitRepo: true,
                ...(stashCommit ? { stashCommit } : {}),
                ...(headShort ? { headShort } : {}),
                dirtyCount: gitInfo.dirtyCount,
                snapshot,
                message: `已无损备份当前工作区 ${dirtyRegularFiles.length} 处未提交改动${stashCommit ? `（编号 ${stashCommit.slice(0, 7)}）` : ""}，原文件未受影响。`,
              });
              return;
            }
          }
          const metaSnap = recordWorkspaceBackupSnapshot(wsDir, {
            backupMode: "git_snapshot",
            label: label || (headShort ? `当前工作区基线备份（版本 ${headShort}）` : "当前工作区轻量备份"),
            stashCommit,
            headShort,
            dirtyCount: gitInfo.dirtyCount,
            files: [],
          });
          if (!metaSnap.ok) {
            sendJson(res, 400, metaSnap);
            return;
          }
          pushInternalEvent("已创建工作区基线备份", metaSnap.snapshot.label, "ok");
          sendJson(res, 200, {
            ok: true,
            autoScanned: true,
            backupMode: "git_snapshot",
            isGitRepo: true,
            ...(stashCommit ? { stashCommit } : {}),
            ...(headShort ? { headShort } : {}),
            dirtyCount: gitInfo.dirtyCount,
            snapshot: metaSnap.snapshot,
            message: headShort
              ? `当前工作区无未提交改动，已记录基线备份（版本 ${headShort}，编号 ${metaSnap.snapshot.snapshotId}），原文件未受影响。`
              : `已记录当前工作区基线备份（编号 ${metaSnap.snapshot.snapshotId}），原文件未受影响。`,
          });
          return;
        }

        // Plain non-Git folder: auto-scan up to 30 regular files (<= 5 MB total)
        const scanned = scanWorkspaceFilesForSnapshot(wsDir, { maxFiles: 30, maxTotalBytes: 5 * 1024 * 1024 });
        if (scanned.files.length > 0) {
          const snapRes = captureLocalFileSnapshot(wsDir, scanned.files, {
            label: label || `整区轻量备份（${scanned.files.length} 个文件）`,
          });
          if (!snapRes.ok) {
            sendJson(res, 400, snapRes);
            return;
          }
          pushInternalEvent("已拍下整区本地备份快照", snapRes.snapshot.label, "ok");
          sendJson(res, 200, {
            ...snapRes,
            autoScanned: true,
            backupMode: "local_snapshot",
            isGitRepo: false,
            totalBytes: scanned.totalBytes,
            skippedCount: scanned.skippedCount,
            message: `已自动扫描并为当前目录 ${snapRes.snapshot.filesChanged} 个文件拍下轻量备份快照（${snapRes.snapshot.snapshotId}）。`,
          });
          return;
        }

        const emptySnap = recordWorkspaceBackupSnapshot(wsDir, {
          backupMode: "local_snapshot",
          label: label || "空目录基线快照",
          files: [],
        });
        if (!emptySnap.ok) {
          sendJson(res, 400, emptySnap);
          return;
        }
        pushInternalEvent("已拍下空目录基线快照", emptySnap.snapshot.label, "ok");
        sendJson(res, 200, {
          ok: true,
          autoScanned: true,
          backupMode: "local_snapshot",
          isGitRepo: false,
          totalBytes: 0,
          skippedCount: scanned.skippedCount,
          snapshot: emptySnap.snapshot,
          message: `当前目录暂无可备份普通文件，已记录基线快照（${emptySnap.snapshot.snapshotId}）。`,
        });
          })(sendSnap);
          return captured || { ok: false, status: 500, error: "创建备份快照未返回结果。" };
        };

        if (opts.writeIdempotency && body.requestId !== undefined) {
          const guarded = await opts.writeIdempotency.execute({
            requestId: body.requestId,
            opKey: "undo.snapshot",
            scopeKey: wsDir,
            payload: { files: explicitFiles, label },
            run: runSnapshot,
          });
          if (!guarded.ok) {
            const failBody = guarded.result && typeof guarded.result === "object"
              ? { ...guarded.result, ok: false, ...(guarded.reason ? { reason: guarded.reason } : {}), ...(guarded.requestId ? { requestId: guarded.requestId } : {}) }
              : { ok: false, error: guarded.error, ...(guarded.reason ? { reason: guarded.reason } : {}), ...(guarded.requestId ? { requestId: guarded.requestId } : {}) };
            sendJson(res, guarded.status || 400, failBody);
            return;
          }
          const { status: _s, ...cleanBody } = guarded.result || {};
          sendJson(res, 200, {
            ...cleanBody,
            requestId: guarded.requestId,
            ...(guarded.replay ? { replay: true } : {}),
          });
          return;
        }
        const snapOut = await runSnapshot();
        const { status: snapStatus, ...snapClean } = snapOut;
        sendJson(res, snapStatus || 200, snapClean);
      },
    }),
  );

  function disposeVitalsRoutes() {
    while (disposers.length > 0) {
      const fn = disposers.pop();
      try { fn?.(); } catch { /* ignore */ }
    }
  }
  disposeVitalsRoutes.getVitalsSnapshot = () => {
    resetTelemetryDayIfNeeded();
    return {
      tokenStats: buildTokenStats(null),
      heartbeat: { stepCount: telemetry.stepCount },
    };
  };
  return disposeVitalsRoutes;
}
