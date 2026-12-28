/**
 * Local Harness & Project Source Underlying Asset Cards (`daemon/harness-asset-card.mjs`).
 *
 * Pure empirical asset registry inspired by ShellMind mobile's `DeviceAssetCard`:
 * - Strict 4-state epistemic truth model: `verified` | `detected` | `unknown` | `unsupported`.
 *   Never guesses capabilities from an app name and never outputs any API key, token,
 *   CSRF secret, cookie, password, E2EE key, or private key material.
 * - Aggregates 3 underlying local asset layers:
 *     1. Local Harnesses (Antigravity, DSH, Codex, WorkBuddy, VS Code, visible Edge/Chrome & CDP 9222/19222,
 *        ShellMind mobile companion & public tunnel truth) across 5 fixed dimensions per harness:
 *          - `installAndLiveness`
 *          - `uiAndHotReloadBoundary`
 *          - `sessionAndModelPrimitives`
 *          - `nativeToolsAndDocs`
 *          - `verifiedShortestPathAndCaveats`
 *     2. Local Core Project Sources & Installed Plugin Truth (`scratch/` repos + `~/.gemini/config/plugins/`),
 *        including MCP/Hooks/Sidecar capabilities, source-truth path matching, and copy version-drift detection
 *        (e.g. `chemsmith` plugin `0.8.0` vs source repo `0.9.2`).
 *     3. Persistent Empirical Store (`<exoHome>/asset-cards/current.json`):
 *          - `loadOrBuildAssetCards({ forceRefresh })`
 *          - `recordVerifiedFact(targetId, factKey, status, evidence)`
 *          - `buildCompactAssetSummary(card)` (strictly < 2.5KB for `manifest?compact=1` first-screen use)
 *
 * Pure Node ESM, zero external dependencies.
 */
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { atomicWriteJson } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyShared, sendJson as sendJsonDefault } from "../core/shared-http.mjs";

const execFileAsync = promisify(execFile);

export const ASSET_CARD_SCHEMA_VERSION = 1;
export const ASSET_CARD_SCHEMA_NAME = "exoskeleton-local-harness-asset-cards-v1";
export const ASSET_FACT_STATES = Object.freeze(["verified", "detected", "unknown", "unsupported"]);
export const HARNESS_DIMENSIONS = Object.freeze([
  "installAndLiveness",
  "uiAndHotReloadBoundary",
  "sessionAndModelPrimitives",
  "nativeToolsAndDocs",
  "verifiedShortestPathAndCaveats",
]);
export const COMPACT_ASSET_SUMMARY_MAX_BYTES = 2500; // strictly < 2.5KB (2560 bytes)

export const ASSETS_ROUTE_PATH = "/api/exoskeleton/assets";
export const ASSETS_REFRESH_ROUTE_PATH = "/api/exoskeleton/assets/refresh";
export const ASSETS_VERIFY_ROUTE_PATH = "/api/exoskeleton/assets/verify";

const VALID_STATE_SET = new Set(ASSET_FACT_STATES);
const VALID_DIMENSION_SET = new Set(HARNESS_DIMENSIONS);
const SAFE_TARGET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const SAFE_FACT_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/;
const DEFAULT_CDP_PROBE_TIMEOUT_MS = 450;
const DEFAULT_PROCESS_PROBE_TIMEOUT_MS = 2200;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_VERIFIED_FACTS_TOTAL = 240;

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(MODULE_DIR, "..");

const SENSITIVE_KEY_RE = /(?:api[_-]?key|secret|token|csrf|password|passwd|private[_-]?key|cookie|authorization|bearer|e2ee[_-]?key|session[_-]?key|refresh[_-]?token|access[_-]?token|auth[_-]?header|client[_-]?secret|x-api-key|signing[_-]?key|(?:^|[_.-])pem(?:$|[_.-])|private[_-]?pem|pem[_-]?key|(?:^|[_.-])credentials?(?:$|[_.-]))/i;
const SECRET_VALUE_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}\b/gi,
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:csrf|token|secret|apikey|api_key|e2ee_key|auth_token)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi,
];

const clean = (v, max = 260) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * Redact any secret-like patterns from free-form text.
 */
export function redactSecretText(raw, maxLen = 400) {
  if (typeof raw !== "string") return "";
  let out = raw;
  for (const re of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  return clean(out, maxLen);
}

/**
 * Recursively sanitize any object/array/string so zero plaintext secrets can ever
 * be persisted to disk, returned over HTTP, or embedded in compact manifest summaries.
 */
export function sanitizeAssetPayload(value, depth = 0) {
  if (depth > 10) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return redactSecretText(value, 600);
  if (Array.isArray(value)) {
    return value.slice(0, 120).map((item) => sanitizeAssetPayload(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      out[k] = sanitizeAssetPayload(v, depth + 1);
    }
    return out;
  }
  return redactSecretText(String(value), 200);
}

const readJsonBodyDefault = (req, maxBytes = 512 * 1024) => readJsonBodyShared(req, maxBytes);

function safeReadJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function safeReadTextBounded(filePath, maxBytes = 256 * 1024) {
  if (!filePath || !existsSync(filePath)) return "";
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size > maxBytes) return "";
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function safeReaddirNames(dirPath, { onlyDirs = false, onlyFiles = false } = {}) {
  if (!dirPath || !existsSync(dirPath)) return [];
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
      if (onlyDirs && !e.isDirectory()) continue;
      if (onlyFiles && !e.isFile()) continue;
      out.push(e.name);
    }
    return out.sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function parsePyprojectVersion(text) {
  if (!text) return "";
  const projectBlock = text.match(/\[project\][\s\S]*?(?=\n\[|$)/i);
  const scope = projectBlock ? projectBlock[0] : text;
  const m = scope.match(/^\s*version\s*=\s*["']([^"'\r\n]+)["']/m);
  return m ? clean(m[1], 40) : "";
}

function parseGradleVersion(text) {
  if (!text) return { versionName: "", versionCode: null };
  const nameMatch = text.match(/\bversionName\s+["']([^"'\r\n]+)["']/);
  const codeMatch = text.match(/\bversionCode\s+(\d+)/);
  return {
    versionName: nameMatch ? clean(nameMatch[1], 40) : "",
    versionCode: codeMatch ? Number(codeMatch[1]) : null,
  };
}

function extractUiResourceUrisFromText(text, namespaceHint = "") {
  if (!text) return [];
  const matches = text.match(/\bui:\/\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+/g) || [];
  const seen = new Set();
  const out = [];
  const hint = clean(namespaceHint, 60).toLowerCase();
  for (const uri of matches) {
    const cleaned = uri.replace(/[.,;:'")\]}]+$/, "");
    if (!cleaned || seen.has(cleaned)) continue;
    if (hint && !cleaned.toLowerCase().includes(hint)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 8) break;
  }
  return out;
}

function resolveEnvPaths(opts = {}) {
  const env = opts.env && typeof opts.env === "object" ? opts.env : process.env;
  const disableLive = opts.disableLiveHostDiscovery === true;
  const hasCustomHome = typeof opts.homeDir === "string" && opts.homeDir.trim().length > 0;
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim()
    ? resolve(opts.exoHome.trim())
    : join(hasCustomHome ? resolve(opts.homeDir.trim()) : homedir(), ".exoskeleton");

  // When running in isolated/blocked-host-discovery mode without explicit custom roots,
  // confine probes inside an isolated virtual root under exoHome so tests never leak host state.
  const isolatedBase = disableLive && !hasCustomHome ? join(exoHome, "__isolated_probe_root__") : "";
  const homeDir = hasCustomHome
    ? resolve(opts.homeDir.trim())
    : (isolatedBase || homedir());
  const useCustomOrIsolated = hasCustomHome || Boolean(isolatedBase);

  const localAppData = typeof opts.localAppData === "string" && opts.localAppData.trim()
    ? resolve(opts.localAppData.trim())
    : (useCustomOrIsolated ? join(homeDir, "AppData", "Local") : (env.LOCALAPPDATA || join(homeDir, "AppData", "Local")));
  const appData = typeof opts.appData === "string" && opts.appData.trim()
    ? resolve(opts.appData.trim())
    : (useCustomOrIsolated ? join(homeDir, "AppData", "Roaming") : (env.APPDATA || join(homeDir, "AppData", "Roaming")));
  const programFiles = typeof opts.programFiles === "string" && opts.programFiles.trim()
    ? resolve(opts.programFiles.trim())
    : (useCustomOrIsolated ? join(homeDir, "ProgramFiles") : (env.ProgramFiles || "C:\\Program Files"));
  const programFilesX86 = typeof opts.programFilesX86 === "string" && opts.programFilesX86.trim()
    ? resolve(opts.programFilesX86.trim())
    : (useCustomOrIsolated ? join(homeDir, "ProgramFilesX86") : (env["ProgramFiles(x86)"] || "C:\\Program Files (x86)"));
  const scratchDir = typeof opts.scratchDir === "string" && opts.scratchDir.trim()
    ? resolve(opts.scratchDir.trim())
    : join(homeDir, ".gemini", "antigravity", "scratch");
  const pluginsDir = typeof opts.pluginsDir === "string" && opts.pluginsDir.trim()
    ? resolve(opts.pluginsDir.trim())
    : join(homeDir, ".gemini", "config", "plugins");
  const repoRoot = typeof opts.repoRoot === "string" && opts.repoRoot.trim()
    ? resolve(opts.repoRoot.trim())
    : (useCustomOrIsolated ? join(scratchDir, "dsh-workbench-v2") : DEFAULT_REPO_ROOT);

  return {
    env,
    homeDir,
    exoHome,
    localAppData,
    appData,
    programFiles,
    programFilesX86,
    scratchDir,
    pluginsDir,
    repoRoot,
    storePath: join(exoHome, "asset-cards", "current.json"),
  };
}

function findCommandInPath(cmdName, envPath = "", exts = null) {
  if (!cmdName || !envPath) return "";
  const isWin = process.platform === "win32";
  const suffixes = Array.isArray(exts)
    ? exts
    : (isWin ? ["", ".exe", ".cmd", ".ps1", ".bat"] : [""]);
  const dirs = String(envPath).split(delimiter).map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of suffixes) {
      const candidate = join(dir, `${cmdName}${ext}`);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch { /* ignore */ }
    }
  }
  return "";
}

async function defaultProbeProcesses() {
  const counts = new Map();
  const addProc = (rawName) => {
    const key = String(rawName || "").trim().toLowerCase().replace(/\.exe$/i, "");
    if (!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
  };
  try {
    if (process.platform === "win32") {
      // Uses tasklist CSV (process image name only — never inspects command-line args)
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
        windowsHide: true,
        timeout: DEFAULT_PROCESS_PROBE_TIMEOUT_MS,
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)"/);
        if (m) addProc(m[1]);
      }
    } else {
      const { stdout } = await execFileAsync("ps", ["-eo", "comm="], {
        timeout: DEFAULT_PROCESS_PROBE_TIMEOUT_MS,
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const line of String(stdout || "").split(/\r?\n/)) {
        addProc(basename(line.trim()));
      }
    }
  } catch {
    return new Map();
  }
  return counts;
}

function normalizeProcessMap(raw) {
  const map = new Map();
  if (!raw) return map;
  if (raw instanceof Map) {
    for (const [k, v] of raw.entries()) {
      const key = String(k || "").trim().toLowerCase().replace(/\.exe$/i, "");
      if (key) map.set(key, Number(v) || 1);
    }
    return map;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const key = String(item || "").trim().toLowerCase().replace(/\.exe$/i, "");
      if (key) map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      const key = String(k || "").trim().toLowerCase().replace(/\.exe$/i, "");
      if (key && Number(v) > 0) map.set(key, Number(v));
    }
  }
  return map;
}

function probeLoopbackCdpPort(port, timeoutMs = DEFAULT_CDP_PROBE_TIMEOUT_MS) {
  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProbe(val);
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/json/version",
        method: "GET",
        headers: { accept: "application/json" },
        agent: false,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
          if (body.length > 64 * 1024) {
            try { req.destroy(); } catch { /* ignore */ }
            finish({ port, reachable: false, browser: "", protocolVersion: "" });
          }
        });
        res.on("end", () => {
          if (res.statusCode !== 200) {
            finish({ port, reachable: false, browser: "", protocolVersion: "" });
            return;
          }
          try {
            const data = JSON.parse(body);
            finish({
              port,
              reachable: true,
              browser: clean(data.Browser || data.browser || "", 100),
              protocolVersion: clean(data["Protocol-Version"] || data.protocolVersion || "", 40),
            });
          } catch {
            finish({ port, reachable: false, browser: "", protocolVersion: "" });
          }
        });
      },
    );
    const timer = setTimeout(() => {
      try { req.destroy(); } catch { /* ignore */ }
      finish({ port, reachable: false, browser: "", protocolVersion: "" });
    }, Math.max(100, timeoutMs));
    timer.unref?.();
    req.on("error", () => finish({ port, reachable: false, browser: "", protocolVersion: "" }));
    req.end();
  });
}

async function defaultProbeCdpPorts(ports = [9222, 19222]) {
  const results = await Promise.all(ports.map((p) => probeLoopbackCdpPort(p)));
  return results;
}

function makeDimension(status, summary, facts = {}, evidence = []) {
  const safeStatus = VALID_STATE_SET.has(status) ? status : "unknown";
  return {
    status: safeStatus,
    summary: redactSecretText(summary || "", 260),
    facts: sanitizeAssetPayload(facts),
    evidence: (Array.isArray(evidence) ? evidence : [])
      .map((e) => redactSecretText(String(e || ""), 220))
      .filter(Boolean)
      .slice(0, 12),
  };
}

function deriveOverallStatus(dimensions) {
  const states = HARNESS_DIMENSIONS.map((d) => dimensions?.[d]?.status || "unknown");
  if (states.every((s) => s === "unsupported")) return "unsupported";
  if (states.includes("verified")) return "verified";
  if (states.includes("detected")) return "detected";
  if (states.includes("unsupported") && states.every((s) => s === "unsupported" || s === "unknown")) {
    return "unsupported";
  }
  return "unknown";
}

function normalizeVerifiedFactsLedger(raw) {
  const ledger = {};
  if (!raw || typeof raw !== "object") return ledger;
  for (const [targetId, targetFacts] of Object.entries(raw)) {
    if (!SAFE_TARGET_ID_RE.test(targetId) || !targetFacts || typeof targetFacts !== "object") continue;
    const cleanTarget = {};
    for (const [factKey, entry] of Object.entries(targetFacts)) {
      if (!SAFE_FACT_KEY_RE.test(factKey) || !entry || typeof entry !== "object") continue;
      const st = VALID_STATE_SET.has(entry.status) ? entry.status : "unknown";
      cleanTarget[factKey] = {
        targetId,
        factKey,
        status: st,
        evidence: sanitizeAssetPayload(entry.evidence ?? ""),
        ...(VALID_DIMENSION_SET.has(entry.dimension) ? { dimension: entry.dimension } : {}),
        ...(entry.note ? { note: redactSecretText(String(entry.note), 240) } : {}),
        ...(entry.actor ? { actor: redactSecretText(String(entry.actor), 80) } : {}),
        verifiedAt: typeof entry.verifiedAt === "string" && entry.verifiedAt.trim()
          ? clean(entry.verifiedAt, 60)
          : new Date().toISOString(),
      };
    }
    if (Object.keys(cleanTarget).length > 0) ledger[targetId] = cleanTarget;
  }
  return ledger;
}

function countVerifiedFacts(ledger) {
  let total = 0;
  let verifiedCount = 0;
  for (const targetFacts of Object.values(ledger || {})) {
    if (!targetFacts || typeof targetFacts !== "object") continue;
    for (const entry of Object.values(targetFacts)) {
      total += 1;
      if (entry?.status === "verified") verifiedCount += 1;
    }
  }
  return { total, verifiedCount };
}

function applyVerifiedFactsToHarness(card, ledgerForTarget) {
  const facts = ledgerForTarget && typeof ledgerForTarget === "object" ? { ...ledgerForTarget } : {};
  card.verifiedFacts = facts;
  for (const entry of Object.values(facts)) {
    const dimName = VALID_DIMENSION_SET.has(entry.dimension)
      ? entry.dimension
      : "verifiedShortestPathAndCaveats";
    const dim = card.dimensions[dimName];
    if (!dim) continue;
    const evText = typeof entry.evidence === "string"
      ? entry.evidence
      : JSON.stringify(entry.evidence);
    const tagged = `[${entry.status}] ${entry.factKey}: ${redactSecretText(evText, 160)}`;
    if (!dim.evidence.includes(tagged)) {
      dim.evidence = [...dim.evidence, tagged].slice(-12);
    }
    if (entry.status === "verified" && (dim.status === "unknown" || dim.status === "detected")) {
      dim.status = "verified";
    } else if (entry.status === "unsupported" && dim.status === "unknown") {
      dim.status = "unsupported";
    }
    if (!dim.facts.verifiedFactKeys) dim.facts.verifiedFactKeys = [];
    if (Array.isArray(dim.facts.verifiedFactKeys) && !dim.facts.verifiedFactKeys.includes(entry.factKey)) {
      dim.facts.verifiedFactKeys.push(entry.factKey);
    }
  }
  card.overallStatus = deriveOverallStatus(card.dimensions);
  return card;
}

function scanProjectsAndPlugins(paths, { disableLiveHostDiscovery = false } = {}) {
  const projects = [];
  const seenProjectKeys = new Set();

  const inspectProjectDir = (dirPath) => {
    if (!dirPath || !existsSync(dirPath)) return;
    let st;
    try { st = statSync(dirPath); } catch { return; }
    if (!st.isDirectory()) return;
    const resolved = resolve(dirPath);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seenProjectKeys.has(key)) return;

    const dirName = basename(resolved);
    const pkgPath = join(resolved, "package.json");
    const pyPath = join(resolved, "pyproject.toml");
    const gradlePath = join(resolved, "app", "build.gradle");
    const isGitRepo = existsSync(join(resolved, ".git"));
    const pkgJson = safeReadJson(pkgPath);
    const pyText = safeReadTextBounded(pyPath, 64 * 1024);
    const gradleText = safeReadTextBounded(gradlePath, 64 * 1024);

    const hasCodeManifest = Boolean(pkgJson || pyText || gradleText);
    if (!hasCodeManifest && !isGitRepo) return;

    seenProjectKeys.add(key);

    let stack = "docs-or-other";
    let version = "";
    let name = dirName;
    if (pkgJson) {
      stack = "node";
      version = clean(pkgJson.version, 40);
      name = clean(pkgJson.name, 80) || dirName;
    } else if (pyText) {
      stack = "python";
      version = parsePyprojectVersion(pyText);
      const nameMatch = pyText.match(/^\s*name\s*=\s*["']([^"'\r\n]+)["']/m);
      if (nameMatch) name = clean(nameMatch[1], 80);
    } else if (gradleText) {
      stack = "android-gradle";
      const gv = parseGradleVersion(gradleText);
      version = gv.versionName;
    }

    const shells = {};
    const agyShellPluginPath = join(resolved, "shells", "antigravity", "plugin.json");
    const agyShellPlugin = safeReadJson(agyShellPluginPath);
    if (agyShellPlugin) {
      shells.antigravity = {
        pluginName: clean(agyShellPlugin.name, 80),
        version: clean(agyShellPlugin.version, 40),
        manifestPath: agyShellPluginPath,
      };
    }
    const dshShellPkgPath = join(resolved, "shells", "dsh", "package.json");
    const dshShellPkg = safeReadJson(dshShellPkgPath);
    if (dshShellPkg) {
      shells.dsh = {
        name: clean(dshShellPkg.name, 80),
        version: clean(dshShellPkg.version, 40),
        manifestPath: dshShellPkgPath,
      };
    }

    // Read-only scan of known source MCP server files for real `ui://` resource URIs
    const mcpResourceUris = [];
    const candidateMcpFiles = [
      join(resolved, "src", dirName.toLowerCase(), "mcp_server.py"),
      join(resolved, "src", name.toLowerCase(), "mcp_server.py"),
      join(resolved, "shells", "antigravity", "server", "mcp-server.mjs"),
    ];
    for (const f of candidateMcpFiles) {
      const txt = safeReadTextBounded(f, 512 * 1024);
      if (!txt) continue;
      for (const uri of extractUiResourceUrisFromText(txt)) {
        if (!mcpResourceUris.includes(uri)) mcpResourceUris.push(uri);
      }
    }

    const hasTests = existsSync(join(resolved, "tests"))
      || existsSync(join(resolved, "app", "src", "test"))
      || Boolean(pkgJson?.scripts?.test);

    projects.push({
      id: dirName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-"),
      dirName,
      name,
      path: resolved,
      stack,
      version: version || null,
      isGitRepo,
      hasTests,
      ...(Object.keys(shells).length > 0 ? { shells } : {}),
      ...(mcpResourceUris.length > 0 ? { mcpResourceUris } : {}),
      status: hasCodeManifest ? "detected" : "unknown",
    });
  };

  if (!disableLiveHostDiscovery || existsSync(paths.scratchDir)) {
    if (existsSync(paths.scratchDir)) {
      for (const name of safeReaddirNames(paths.scratchDir, { onlyDirs: true })) {
        if (name.startsWith(".")) continue;
        inspectProjectDir(join(paths.scratchDir, name));
      }
    }
    if (paths.repoRoot && existsSync(paths.repoRoot)) {
      inspectProjectDir(paths.repoRoot);
    }
  }

  // Build lookup index from source repos -> antigravity plugin manifests / project versions
  const sourceTruthIndex = new Map();
  for (const proj of projects) {
    const registerKey = (k, entry) => {
      const norm = String(k || "").trim().toLowerCase();
      if (norm && !sourceTruthIndex.has(norm)) sourceTruthIndex.set(norm, entry);
    };
    if (proj.shells?.antigravity?.pluginName) {
      const entry = {
        projectId: proj.id,
        sourceRepoPath: proj.path,
        sourceManifestPath: proj.shells.antigravity.manifestPath,
        sourceVersion: proj.shells.antigravity.version || proj.version || null,
        repoVersion: proj.version || null,
        mcpResourceUris: proj.mcpResourceUris || [],
      };
      registerKey(proj.shells.antigravity.pluginName, entry);
    }
    const baseEntry = {
      projectId: proj.id,
      sourceRepoPath: proj.path,
      sourceManifestPath: proj.shells?.antigravity?.manifestPath || null,
      sourceVersion: proj.shells?.antigravity?.version || proj.version || null,
      repoVersion: proj.version || null,
      mcpResourceUris: proj.mcpResourceUris || [],
    };
    registerKey(proj.dirName, baseEntry);
    registerKey(proj.name, baseEntry);
  }

  const installedPlugins = [];
  const driftedPlugins = [];
  if (existsSync(paths.pluginsDir)) {
    for (const dirName of safeReaddirNames(paths.pluginsDir, { onlyDirs: true })) {
      if (dirName.startsWith(".")) continue;
      const pluginDir = join(paths.pluginsDir, dirName);
      const pluginJson = safeReadJson(join(pluginDir, "plugin.json"));
      const mcpConfig = safeReadJson(join(pluginDir, "mcp_config.json"));
      const hooksJson = safeReadJson(join(pluginDir, "hooks.json"));

      const pluginName = clean(pluginJson?.name || dirName, 80);
      const displayName = clean(pluginJson?.displayName || pluginName, 120);
      const installedVersion = clean(pluginJson?.version, 40) || null;

      // MCP capability (server names + command basename only; NEVER read `env`)
      const mcpServers = [];
      const mcpCommandHints = [];
      const pluginResourceUris = [];
      if (mcpConfig?.mcpServers && typeof mcpConfig.mcpServers === "object") {
        for (const [serverName, cfg] of Object.entries(mcpConfig.mcpServers)) {
          if (!serverName || typeof serverName !== "string") continue;
          mcpServers.push(clean(serverName, 80));
          if (cfg && typeof cfg === "object") {
            if (typeof cfg.command === "string" && cfg.command.trim()) {
              mcpCommandHints.push(basename(cfg.command.trim()));
            }
            for (const uriField of [cfg.resourceUri, cfg.uiResourceUri]) {
              if (typeof uriField === "string" && /^ui:\/\//i.test(uriField.trim())) {
                pluginResourceUris.push(clean(uriField.trim(), 200));
              }
            }
          }
        }
      }

      // Check local plugin server files for explicit `ui://` resource URIs
      for (const rel of ["server/mcp-server.mjs", "server/index.mjs", "mcp_server.py"]) {
        const txt = safeReadTextBounded(join(pluginDir, rel), 256 * 1024);
        if (!txt) continue;
        for (const uri of extractUiResourceUrisFromText(txt)) {
          if (!pluginResourceUris.includes(uri)) pluginResourceUris.push(uri);
        }
      }

      // Hooks capability (event names only)
      const hookEvents = [];
      if (hooksJson && typeof hooksJson === "object") {
        const hookRoot = hooksJson.hooks && typeof hooksJson.hooks === "object" ? hooksJson.hooks : hooksJson;
        for (const key of Object.keys(hookRoot)) {
          if (key === "description" || key === "version" || key === "$schema") continue;
          hookEvents.push(clean(key, 60));
        }
      }

      const skills = safeReaddirNames(join(pluginDir, "skills"), { onlyDirs: true });
      const hasRules = existsSync(join(pluginDir, "rules"));
      const hasSidecarOrUi = existsSync(join(pluginDir, "ui"))
        || existsSync(join(pluginDir, "server"))
        || existsSync(join(pluginDir, ".runtime"))
        || existsSync(join(pluginDir, "scripts"));

      const matchedSource =
        sourceTruthIndex.get(pluginName.toLowerCase())
        || sourceTruthIndex.get(dirName.toLowerCase())
        || null;

      if (matchedSource && Array.isArray(matchedSource.mcpResourceUris)) {
        for (const uri of matchedSource.mcpResourceUris) {
          if (!pluginResourceUris.includes(uri)) pluginResourceUris.push(uri);
        }
      }

      let versionDrift;
      if (matchedSource && matchedSource.sourceVersion && installedVersion) {
        const hasDrift = matchedSource.sourceVersion !== installedVersion;
        versionDrift = {
          hasDrift,
          installedVersion,
          sourceVersion: matchedSource.sourceVersion,
          status: hasDrift ? "detected" : "verified",
          detail: hasDrift
            ? `已装副本 ${installedVersion} 与源码真源 ${matchedSource.sourceVersion} 存在版本漂移`
            : `已装副本与源码真源版本一致（${installedVersion}）`,
        };
        if (hasDrift) {
          driftedPlugins.push({
            pluginId: pluginName.toLowerCase(),
            installedVersion,
            sourceVersion: matchedSource.sourceVersion,
            pluginDir,
            sourceRepoPath: matchedSource.sourceRepoPath,
          });
        }
      } else if (matchedSource) {
        versionDrift = {
          hasDrift: false,
          installedVersion,
          sourceVersion: matchedSource.sourceVersion || null,
          status: "unknown",
          detail: "匹配到源码仓，但缺少可对比版本号",
        };
      } else {
        versionDrift = {
          hasDrift: false,
          installedVersion,
          sourceVersion: null,
          status: "unknown",
          detail: "外部或第三方已装插件，本机 scratch/ 未匹配源码仓",
        };
      }

      installedPlugins.push({
        id: pluginName.toLowerCase(),
        dirName,
        name: pluginName,
        displayName,
        version: installedVersion,
        pluginDir,
        status: pluginJson || mcpServers.length > 0 || hookEvents.length > 0 ? "detected" : "unknown",
        capabilities: {
          hasMcp: mcpServers.length > 0,
          mcpServers,
          ...(mcpCommandHints.length > 0 ? { mcpCommandHints } : {}),
          ...(pluginResourceUris.length > 0 ? { mcpResourceUris: pluginResourceUris } : {}),
          hasHooks: hookEvents.length > 0,
          hookEvents,
          hasSidecarOrUi,
          hasSkills: skills.length > 0,
          skills,
          hasRules,
        },
        sourceTruth: matchedSource
          ? {
              matched: true,
              projectId: matchedSource.projectId,
              sourceRepoPath: matchedSource.sourceRepoPath,
              sourceManifestPath: matchedSource.sourceManifestPath,
              sourceVersion: matchedSource.sourceVersion,
            }
          : {
              matched: false,
              projectId: null,
              sourceRepoPath: null,
              sourceManifestPath: null,
              sourceVersion: null,
            },
        versionDrift,
      });
    }
  }

  return {
    scratchDir: paths.scratchDir,
    pluginsDir: paths.pluginsDir,
    projectCount: projects.length,
    pluginCount: installedPlugins.length,
    driftCount: driftedPlugins.length,
    projects: projects.sort((a, b) => a.id.localeCompare(b.id)),
    installedPlugins: installedPlugins.sort((a, b) => a.id.localeCompare(b.id)),
    driftedPlugins: driftedPlugins.sort((a, b) => a.pluginId.localeCompare(b.pluginId)),
  };
}

function findLatestDirEntry(parentDir) {
  if (!parentDir || !existsSync(parentDir)) return "";
  const dirs = safeReaddirNames(parentDir, { onlyDirs: true });
  if (dirs.length === 0) return "";
  return join(parentDir, dirs[dirs.length - 1]);
}

function findCodexBinary(paths, envPath) {
  const binRoot = join(paths.localAppData, "OpenAI", "Codex", "bin");
  if (existsSync(binRoot)) {
    for (const sub of safeReaddirNames(binRoot, { onlyDirs: true })) {
      const exe = join(binRoot, sub, "codex.exe");
      if (existsSync(exe)) return exe;
    }
  }
  const pluginBin = join(paths.homeDir, ".codex", "plugins", ".plugin-appserver", "codex.exe");
  if (existsSync(pluginBin)) return pluginBin;
  return findCommandInPath("codex", envPath);
}

function findWorkBuddyInstall(paths) {
  const versionsDir = join(paths.programFiles, "WorkBuddy", "versions");
  if (existsSync(versionsDir)) {
    const dirs = safeReaddirNames(versionsDir, { onlyDirs: true }).filter((d) => !d.startsWith("."));
    const sorted = dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const ver of sorted) {
      const exe = join(versionsDir, ver, "WorkBuddy-app.exe");
      if (existsSync(exe)) return { exePath: exe, version: ver };
    }
  }
  const localExe = join(paths.localAppData, "Programs", "WorkBuddy", "WorkBuddy.exe");
  if (existsSync(localExe)) return { exePath: localExe, version: "" };
  return { exePath: "", version: "" };
}

async function safeInvokeOpt(fn, fallback = null) {
  if (typeof fn !== "function") return fallback;
  try {
    const res = await Promise.resolve(fn());
    return res ?? fallback;
  } catch {
    return fallback;
  }
}

async function probeHarnesses(paths, projectsAndPlugins, opts = {}) {
  const disableLive = opts.disableLiveHostDiscovery === true;
  const envPath = opts.env?.PATH ?? (disableLive ? "" : process.env.PATH || "");

  const [procRaw, cdpRaw, shellsRaw, sessionsRaw, agyHasCreds, webAiStatus, remoteStatus, frpStatus, relayStatus, e2eeStreamStatus] =
    await Promise.all([
      typeof opts.probeProcesses === "function"
        ? safeInvokeOpt(opts.probeProcesses, new Map())
        : (disableLive ? Promise.resolve(new Map()) : defaultProbeProcesses()),
      typeof opts.probeCdp === "function"
        ? safeInvokeOpt(opts.probeCdp, [])
        : (disableLive ? Promise.resolve([]) : defaultProbeCdpPorts([9222, 19222])),
      safeInvokeOpt(opts.getConnectedShells, []),
      safeInvokeOpt(opts.listAllSessions, null),
      safeInvokeOpt(() => opts.getAntigravityApi?.()?.hasCredentials?.() === true, false),
      safeInvokeOpt(opts.getWebAiStatus, null),
      safeInvokeOpt(opts.getRemoteStatus, null),
      safeInvokeOpt(opts.getFrpStatus, null),
      safeInvokeOpt(opts.getMobileRelayStatus, null),
      safeInvokeOpt(opts.getE2eeStreamStatus, null),
    ]);

  const procMap = normalizeProcessMap(procRaw);
  const cdpList = Array.isArray(cdpRaw) ? cdpRaw : [];
  const shells = Array.isArray(shellsRaw) ? shellsRaw.filter((s) => s && s.connected !== false) : [];
  const sessionHosts = Array.isArray(sessionsRaw?.hosts) ? sessionsRaw.hosts : [];

  const findShell = (hostId) => shells.find((s) => String(s.hostId || "").toLowerCase() === hostId);
  const findSessionHost = (hostId) => sessionHosts.find((h) => String(h.hostId || "").toLowerCase() === hostId);
  const resolveCmd = (name) => {
    if (typeof opts.probeCommand === "function") {
      try { return clean(opts.probeCommand(name), 300); } catch { return ""; }
    }
    return findCommandInPath(name, envPath);
  };

  const pluginById = new Map(projectsAndPlugins.installedPlugins.map((p) => [p.id, p]));
  const projectById = new Map(projectsAndPlugins.projects.map((p) => [p.id, p]));
  const harnesses = [];

  // 1. Antigravity
  {
    const exeCandidates = [
      join(paths.localAppData, "Programs", "antigravity", "Antigravity.exe"),
      join(paths.localAppData, "Programs", "Antigravity", "Antigravity.exe"),
    ];
    const exePath = exeCandidates.find((p) => existsSync(p)) || "";
    const dataDir = join(paths.homeDir, ".gemini", "antigravity");
    const builtinSkillsDir = join(dataDir, "builtin", "skills");
    const builtinSkills = safeReaddirNames(builtinSkillsDir, { onlyDirs: true });
    const agyProcCount = procMap.get("antigravity") || 0;
    const shell = findShell("antigravity");
    const sessHost = findSessionHost("antigravity");
    const exoPlugin = pluginById.get("exoskeleton-shell") || null;

    const installed = Boolean(exePath || existsSync(dataDir));
    const running = agyProcCount > 0 || Boolean(shell) || Boolean(sessHost?.online);
    const liveStatus = running && (shell || agyHasCreds || sessHost?.online)
      ? "verified"
      : (installed || running ? "detected" : "unknown");

    const modelIds = Array.isArray(sessHost?.models)
      ? sessHost.models.map((m) => clean(m?.id || m, 80)).filter(Boolean).slice(0, 12)
      : [];

    harnesses.push({
      id: "antigravity",
      name: "Antigravity",
      category: "desktop_ai_harness",
      dimensions: {
        installAndLiveness: makeDimension(
          liveStatus,
          running
            ? `已安装且运行中（进程=${agyProcCount}，外壳在线=${Boolean(shell)}）`
            : (installed ? "检测到本机安装/配置目录，当前未证实运行态" : "未探测到 Antigravity 安装目录"),
          {
            installed,
            running,
            processCount: agyProcCount,
            exePath: exePath || null,
            dataDir: existsSync(dataDir) ? dataDir : null,
            shellConnected: Boolean(shell),
            cliPath: resolveCmd("agy") || null,
          },
          [
            exePath ? `exe:${exePath}` : "",
            existsSync(dataDir) ? `dataDir:${dataDir}` : "",
            agyProcCount > 0 ? `proc:antigravity(${agyProcCount})` : "",
            shell ? "shell_connected:antigravity" : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          exoPlugin ? "detected" : (installed ? "detected" : "unknown"),
          exoPlugin
            ? "通过插件 MCP App 侧栏与 hooks 集成；修改已装插件目录后需刷新/重载宿主侧栏或 MCP 连接"
            : "原生侧栏与 MCP App 载体状态待实证（未检测到 exoskeleton-shell 插件）",
          {
            hasAppAsar: Boolean(exePath && existsSync(join(dirname(exePath), "resources", "app.asar"))),
            installedPluginCount: projectsAndPlugins.pluginCount,
            exoskeletonPluginInstalled: Boolean(exoPlugin),
            exoskeletonPluginVersion: exoPlugin?.version || null,
            mcpAppSidePaneSupported: exoPlugin ? true : null,
          },
          [
            exoPlugin ? `plugin:${exoPlugin.pluginDir}` : "",
            exePath && existsSync(join(dirname(exePath), "resources", "app.asar")) ? "asar:resources/app.asar" : "",
          ],
        ),
        sessionAndModelPrimitives: makeDimension(
          (agyHasCreds || sessHost?.online) ? "verified" : (installed ? "detected" : "unknown"),
          (agyHasCreds || sessHost?.online)
            ? `实时会话接口已连通（会话=${Array.isArray(sessHost?.sessions) ? sessHost.sessions.length : Number(sessHost?.sessionCount || 0)}，模型=${modelIds.length}）`
            : "本地仅探测到数据目录，ConversationService/模型实时清单需在线探活证实",
          {
            liveAuthReady: Boolean(agyHasCreds),
            supportsCreateLive: Boolean(sessHost?.supportsCreateLive || agyHasCreds),
            supportsExistingHookInject: Boolean(exoPlugin?.capabilities?.hasHooks || sessHost?.supportsExistingHookInject),
            sessionCount: Array.isArray(sessHost?.sessions) ? sessHost.sessions.length : Number(sessHost?.sessionCount || 0),
            models: modelIds,
          },
          [
            agyHasCreds ? "conversation_service:credentials_present(redacted)" : "",
            sessHost?.online ? `session_relay:${sessHost.source || "online"}` : "",
          ],
        ),
        nativeToolsAndDocs: makeDimension(
          builtinSkills.length > 0 || projectsAndPlugins.pluginCount > 0 ? "detected" : "unknown",
          `内置技能 ${builtinSkills.length} 个，已安装插件 ${projectsAndPlugins.pluginCount} 个`,
          {
            builtinSkillsDir: existsSync(builtinSkillsDir) ? builtinSkillsDir : null,
            builtinSkillCount: builtinSkills.length,
            builtinSkillsSample: builtinSkills.slice(0, 12),
            pluginsDir: existsSync(paths.pluginsDir) ? paths.pluginsDir : null,
            installedPluginIds: projectsAndPlugins.installedPlugins.map((p) => p.id),
          },
          [
            builtinSkills.length > 0 ? `builtin_skills:${builtinSkills.length}` : "",
            projectsAndPlugins.pluginCount > 0 ? `plugins:${projectsAndPlugins.pluginCount}` : "",
          ],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          exoPlugin && (agyHasCreds || shell) ? "verified" : (installed ? "detected" : "unknown"),
          "优先经 MCP 工具 exo_bus / exo_memory / exo_exec / exo_organ 直连外骨骼中枢；原会话唤醒须经授权并另查签收",
          {
            shortestPath: "MCP(exoskeleton-shell) -> loopback daemon /api/exoskeleton/*",
            caveats: [
              "修改源仓后须同步 ~/.gemini/config/plugins/<name> 副本以免版本漂移",
              "绝不直接读取或暴露 language_server 凭据/CSRF 密文",
            ],
          },
          [exoPlugin ? "mcp:exoskeleton-shell" : ""],
        ),
      },
    });
  }

  // 2. DeepSeek Harness (DSH)
  {
    const exePath = join(paths.localAppData, "Programs", "DeepSeek Harness", "DeepSeek Harness.exe");
    const dshHome = join(paths.homeDir, ".dsh");
    const runtimeDir = join(dshHome, "dsh-runtimes", "dsh-primary-runtime");
    const dshCli = resolveCmd("dsh") || (existsSync(join(paths.appData, "npm", "dsh.ps1")) ? join(paths.appData, "npm", "dsh.ps1") : "");
    const dshProcCount = procMap.get("deepseek harness") || 0;
    const cuaProcCount = procMap.get("dsh-cua-windows") || 0;
    const shell = findShell("dsh");
    const sessHost = findSessionHost("dsh");
    const hostSeamsDoc = join(paths.repoRoot, "docs", "HOST-SEAMS.md");
    const dshAssetDoc = join(paths.repoRoot, "docs", "assets", "00_外骨骼与DSH能力资产卡.md");

    const installed = Boolean(existsSync(exePath) || existsSync(dshHome) || dshCli);
    const running = dshProcCount > 0 || Boolean(shell) || Boolean(sessHost?.online);
    const modelIds = Array.isArray(sessHost?.models)
      ? sessHost.models.map((m) => clean(m?.id || m, 80)).filter(Boolean).slice(0, 12)
      : [];

    harnesses.push({
      id: "dsh",
      name: "DeepSeek Harness (DSH)",
      category: "desktop_ai_harness",
      dimensions: {
        installAndLiveness: makeDimension(
          running && (shell || sessHost?.online) ? "verified" : (installed || running ? "detected" : "unknown"),
          running
            ? `已安装且运行中（主进程=${dshProcCount}，CUA=${cuaProcCount}，外壳在线=${Boolean(shell)}）`
            : (installed ? "检测到本机 DSH 安装或 ~/.dsh 目录，当前未证实运行态" : "未探测到 DSH 安装目录"),
          {
            installed,
            running,
            processCount: dshProcCount,
            cuaProcessCount: cuaProcCount,
            exePath: existsSync(exePath) ? exePath : null,
            dshHome: existsSync(dshHome) ? dshHome : null,
            primaryRuntimeExists: existsSync(runtimeDir),
            cliPath: dshCli || null,
            shellConnected: Boolean(shell),
          },
          [
            existsSync(exePath) ? `exe:${exePath}` : "",
            existsSync(dshHome) ? `dshHome:${dshHome}` : "",
            dshProcCount > 0 ? `proc:deepseek harness(${dshProcCount})` : "",
            shell ? "shell_connected:dsh" : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          installed ? "detected" : "unknown",
          installed
            ? "Cordis 插件内核 + sidebarRight 前端注入；外骨骼后台/微扩展可热更新，宿主外壳变更须双空闲静默重启"
            : "未安装 DSH，UI 与热重载边界未知",
          {
            pluginArchitecture: installed ? "cordis_plugin" : null,
            hasAppAsar: existsSync(join(dirname(exePath), "resources", "app.asar")),
            hotReloadKernel: installed ? true : null,
            shellRestartRequiredForBundle: installed ? true : null,
          },
          [existsSync(hostSeamsDoc) ? `doc:${hostSeamsDoc}` : ""],
        ),
        sessionAndModelPrimitives: makeDimension(
          (shell || sessHost?.online) ? "verified" : (installed ? "detected" : "unknown"),
          (shell || sessHost?.online)
            ? `在线宿主 RPC 已接入（会话=${Array.isArray(sessHost?.sessions) ? sessHost.sessions.length : Number(sessHost?.sessionCount || 0)}，模型=${modelIds.length}）`
            : "需 DSH 启动并加载外骨骼薄壳后方可查询实时会话与模型目录",
          {
            online: Boolean(shell || sessHost?.online),
            supportsCreateLive: Boolean(sessHost?.supportsCreateLive),
            supportsExistingDirect: Boolean(sessHost?.supportsExistingDirect),
            sessionCount: Array.isArray(sessHost?.sessions) ? sessHost.sessions.length : Number(sessHost?.sessionCount || 0),
            models: modelIds,
          },
          [shell ? "shell_rpc:dsh" : "", sessHost?.online ? `session_relay:${sessHost.source || "online"}` : ""],
        ),
        nativeToolsAndDocs: makeDimension(
          existsSync(hostSeamsDoc) || existsSync(dshAssetDoc) || existsSync(dshHome) ? "detected" : "unknown",
          "具备 Cordis 服务注入、dsh-cua 桌面自动化及本仓 7 焊点文档",
          {
            cuaDetected: cuaProcCount > 0,
            hostSeamsDoc: existsSync(hostSeamsDoc) ? hostSeamsDoc : null,
            capabilityAssetDoc: existsSync(dshAssetDoc) ? dshAssetDoc : null,
            dshSubdirs: safeReaddirNames(dshHome, { onlyDirs: true }).slice(0, 14),
          },
          [
            existsSync(hostSeamsDoc) ? "doc:HOST-SEAMS.md" : "",
            existsSync(dshAssetDoc) ? "doc:00_外骨骼与DSH能力资产卡.md" : "",
          ],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          shell ? "verified" : (installed ? "detected" : "unknown"),
          "优先复用外骨骼 7 焊点与会话中继 RPC；严禁直接读取未 inject 的 ctx.root",
          {
            shortestPath: "dsh-exoskeleton Cordis bridge -> /api/exoskeleton/sessions/*",
            caveats: [
              "修改 Cordis 前端外壳后须经双空闲静默重启生效",
              "严禁访问未声明 inject 的 ctx.root 属性",
            ],
          },
          [existsSync(dshAssetDoc) ? "doc:00_外骨骼与DSH能力资产卡.md" : ""],
        ),
      },
    });
  }

  // 3. Codex
  {
    const codexHome = join(paths.homeDir, ".codex");
    const codexExe = findCodexBinary(paths, envPath);
    const codexProcCount = procMap.get("codex") || 0;
    const codexSubdirs = safeReaddirNames(codexHome, { onlyDirs: true }).filter((d) => !/secret|auth|token/i.test(d));
    const shell = findShell("codex");
    const sessHost = findSessionHost("codex");
    const codexBridgePath = join(paths.exoHome || join(paths.homeDir, ".exoskeleton"), "runtime", "codex-bridge.json");
    let codexBridgeMeta = null;
    try {
      if (existsSync(codexBridgePath)) codexBridgeMeta = JSON.parse(readFileSync(codexBridgePath, "utf8"));
    } catch { codexBridgeMeta = null; }
    const isBridgePidAlive = (pid) => {
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return Boolean(err && typeof err === "object" && err.code === "EPERM");
      }
    };
    const codexBridgeMetaValid = Boolean(
      codexBridgeMeta && Number(codexBridgeMeta.port) > 0 && typeof codexBridgeMeta.token === "string" && codexBridgeMeta.token.length >= 16,
    );
    const codexBridgePidAlive = codexBridgeMetaValid && Number.isInteger(Number(codexBridgeMeta.pid))
      ? isBridgePidAlive(Number(codexBridgeMeta.pid))
      : false;
    const codexBridgeActive = Boolean(codexBridgeMetaValid && (codexBridgePidAlive || sessHost?.online));
    const installed = Boolean(codexExe || existsSync(codexHome));
    const running = codexProcCount > 0 || Boolean(shell) || Boolean(sessHost?.online) || codexBridgeActive;
    const modelIds = Array.isArray(sessHost?.models)
      ? sessHost.models.map((m) => clean(m?.id || m, 80)).filter(Boolean).slice(0, 12)
      : [];

    harnesses.push({
      id: "codex",
      name: "Codex",
      category: "desktop_ai_harness",
      dimensions: {
        installAndLiveness: makeDimension(
          running && (sessHost?.online || codexBridgeActive || shell) ? "verified" : (installed || running ? "detected" : "unknown"),
          running
            ? `已安装且运行中（进程=${codexProcCount}，二进制=${Boolean(codexExe)}，Mux桥=${codexBridgeActive ? "在线" : "未启"}）`
            : (installed ? "检测到本机 Codex 二进制或 ~/.codex 目录" : "未探测到 Codex 安装"),
          {
            installed,
            running,
            processCount: codexProcCount,
            exePath: codexExe || null,
            codexHome: existsSync(codexHome) ? codexHome : null,
            shellConnected: Boolean(shell),
            muxBridgeActive: codexBridgeActive,
          },
          [
            codexExe ? `exe:${codexExe}` : "",
            existsSync(codexHome) ? `codexHome:${codexHome}` : "",
            codexProcCount > 0 ? `proc:codex(${codexProcCount})` : "",
            codexBridgeActive ? `mux_bridge:127.0.0.1:${codexBridgeMeta.port}` : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          installed ? "detected" : "unknown",
          installed
            ? "官方 Desktop 原生内置 passiveTurnId 流式渲染与 beginDiscovery；Windows 默认以私有 stdio 独占 app-server 并屏蔽本地共享 Daemon（致 app-server-control.sock 报 os error 10050），且 UI 仅靠 JSON-RPC 通知流刷新不 watch 磁盘"
            : "未探测到 Codex，UI 边界未知",
          {
            embeddedSidePaneSupported: installed ? false : null,
            interactionSurface: installed ? "native_desktop_or_cli" : null,
            passiveTurnLiveRenderSupported: installed ? true : null,
            windowsSharedDaemonDisabledInDesktop: installed ? true : null,
            officialCliOverrideEnv: "CODEX_CLI_PATH",
            officialWakeDeepLink: "codex://threads/wake/<threadId>",
          },
          [
            codexExe ? "cli:codex_app_server" : "",
            installed ? "desktop_ui:passiveTurnId+beginDiscovery" : "",
          ],
        ),
        sessionAndModelPrimitives: makeDimension(
          sessHost?.online || codexBridgeActive ? "verified" : (codexExe ? "detected" : "unknown"),
          codexExe
            ? "支持官方 app-server JSON-RPC 完整控制原语（model/list 实证 gpt-6.3-astra 支持 turn/start.effort=persistent、thread/resume、turn/start、turn/steer(expectedTurnId)、turn/interrupt、thread/inject_items、thread/queue/*、thread/goal/*）；同 app-server 实例内多端无锁且毫秒广播，跨进程强闯活跃线程会撞 thread-writer-locks/<id>.lock 单写者锁"
            : "未找到本机 codex 可执行文件，会话原语不可用",
          {
            supportsAppServerRpc: Boolean(codexExe),
            supportsTurnSteer: Boolean(codexExe),
            supportsTurnInterrupt: Boolean(codexExe),
            supportsThreadGoalControl: Boolean(codexExe),
            supportsThreadQueue: Boolean(codexExe),
            supportsCreateLive: false,
            muxBridgeActive: codexBridgeActive,
            sessionCount: Array.isArray(sessHost?.sessions) ? sessHost.sessions.length : Number(sessHost?.sessionCount || 0),
            models: modelIds,
          },
          [
            codexExe ? "primitive:app-server(steer+interrupt+goal+queue)" : "",
            codexBridgeActive ? "mux:shared_app_server_online" : "",
          ],
        ),
        nativeToolsAndDocs: makeDimension(
          codexSubdirs.length > 0 ? "detected" : "unknown",
          codexSubdirs.length > 0
            ? `检测到 ~/.codex 本地模块目录（${codexSubdirs.slice(0, 6).join(", ")}），支持 PreToolUse/PostToolUse 插件钩子与 codex-app-tools/computer-use 桌面插件`
            : "未检测到 ~/.codex 本地工具目录",
          {
            subdirs: codexSubdirs.slice(0, 14),
            hasSessionsDir: existsSync(join(codexHome, "sessions")),
            hasPluginsDir: existsSync(join(codexHome, "plugins")),
            hasComputerUseDir: existsSync(join(codexHome, "computer-use")),
            supportsHooks: true,
          },
          [codexSubdirs.length > 0 ? `codex_dirs:${codexSubdirs.length}` : ""],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          codexBridgeActive || sessHost?.online ? "verified" : (codexExe ? "detected" : "unknown"),
          "首选 CODEX_CLI_PATH 极薄透明 Stdio JSON-RPC 多路复用桥（100% 保留官方原版窗口实时吐字与全部桌面插件，同时手握 turn/steer、turn/interrupt、thread/goal/set 全权控制）；零配置兜底走 codex queue --thread + 不抢焦点深链 codex://threads/wake/<id> + PreToolUse/PostToolUse Hooks",
          {
            shortestPath: codexBridgeActive
              ? "exo-codex-bridge mux (turn/steer + turn/interrupt + thread/resume + thread/goal/set)"
              : "CODEX_CLI_PATH transparent stdio mux bridge (preferred) | codex queue --thread + codex://threads/wake/<id> + hooks (zero-config fallback)",
            caveats: [
              "Windows 上另起独立进程（如 codex exec resume）强闯活跃线程会触发 thread-writer-locks 单写者锁冲突，且不能实时刷新官方 Desktop 窗口",
              "排队成功（queued）或子进程存活均不等于模型已接管当前轮，须以同 app-server 的 turn/steer/start 回执或原会话签收为准",
              "禁止接入 Desktop 私有认证管道 codex-app-tools，禁止通过命令行参数透传私密正文",
            ],
          },
          [
            codexExe ? "verified_client:daemon/codex-local-client.mjs" : "",
            "verified_source_audit:2026-12-27_codex_0.180_desktop_26.1218",
          ],
        ),
      },
    });
  }

  // 4. WorkBuddy
  {
    const wbInstall = findWorkBuddyInstall(paths);
    const wbHome = join(paths.homeDir, ".workbuddy");
    const wbRoaming = join(paths.appData, "WorkBuddy");
    const wbProcCount = procMap.get("workbuddy-app") || procMap.get("workbuddy") || 0;
    const shell = findShell("workbuddy");
    const installed = Boolean(wbInstall.exePath || existsSync(wbHome) || existsSync(wbRoaming));
    const running = wbProcCount > 0 || Boolean(shell);
    const wbSubdirs = safeReaddirNames(wbHome, { onlyDirs: true }).filter((d) => !/auth|secret|token|cookie/i.test(d));

    harnesses.push({
      id: "workbuddy",
      name: "WorkBuddy",
      category: "desktop_ai_harness",
      dimensions: {
        installAndLiveness: makeDimension(
          running ? "detected" : (installed ? "detected" : "unknown"),
          running
            ? `已安装且运行中（版本=${wbInstall.version || "unknown"}，进程=${wbProcCount}）`
            : (installed ? `检测到本机安装（版本=${wbInstall.version || "unknown"}），当前未运行` : "未探测到 WorkBuddy 安装"),
          {
            installed,
            running,
            version: wbInstall.version || null,
            processCount: wbProcCount,
            exePath: wbInstall.exePath || null,
            dataDir: existsSync(wbHome) ? wbHome : null,
            roamingDir: existsSync(wbRoaming) ? wbRoaming : null,
            shellConnected: Boolean(shell),
          },
          [
            wbInstall.exePath ? `exe:${wbInstall.exePath}` : "",
            existsSync(wbHome) ? `home:${wbHome}` : "",
            wbProcCount > 0 ? `proc:workbuddy-app(${wbProcCount})` : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          installed ? "unknown" : "unknown",
          installed
            ? "已检测到 Electron app.asar 形态，但尚未实证外骨骼 UI 嵌入或热重载接口（保持 unknown，禁止瞎猜）"
            : "未探测到 WorkBuddy，UI 边界未知",
          {
            hasAppAsar: Boolean(wbInstall.exePath && existsSync(join(dirname(wbInstall.exePath), "resources", "app.asar"))),
            exoskeletonAdapterVerified: false,
          },
          [],
        ),
        sessionAndModelPrimitives: makeDimension(
          shell ? "verified" : "unknown",
          shell
            ? "WorkBuddy 外骨骼薄壳已在线接入"
            : "尚未接入外骨骼会话中继适配器，会话读写与模型借用能力当前为 unknown",
          {
            shellConnected: Boolean(shell),
            supportsSessionRelay: Boolean(shell),
            models: [],
          },
          [shell ? "shell_connected:workbuddy" : ""],
        ),
        nativeToolsAndDocs: makeDimension(
          wbSubdirs.length > 0 ? "detected" : "unknown",
          wbSubdirs.length > 0
            ? `检测到 ~/.workbuddy 本地目录（${wbSubdirs.slice(0, 6).join(", ")}），未读取敏感认证子目录`
            : "未发现 WorkBuddy 本地开放文档或工具清单",
          {
            subdirs: wbSubdirs.slice(0, 12),
          },
          [wbSubdirs.length > 0 ? `workbuddy_dirs:${wbSubdirs.length}` : ""],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          "unknown",
          "如需接入 WorkBuddy，请先按 shells/ADAPTER_KIT.md 实测 MCP/HTTP 能力并用 POST /api/exoskeleton/assets/verify 写回实证",
          {
            shortestPath: "待按 shells/ADAPTER_KIT.md 实证后写回",
            caveats: [
              "严禁读取 ~/.workbuddy/auth 等凭据目录",
              "未经实测前不可假设其支持外部会话注入",
            ],
          },
          [],
        ),
      },
    });
  }

  // 5. VS Code
  {
    const vscodeExe = join(paths.localAppData, "Programs", "Microsoft VS Code", "Code.exe");
    const vscodeCli = resolveCmd("code")
      || (existsSync(join(paths.localAppData, "Programs", "Microsoft VS Code", "bin", "code.cmd"))
        ? join(paths.localAppData, "Programs", "Microsoft VS Code", "bin", "code.cmd")
        : "");
    const vscodeHome = join(paths.homeDir, ".vscode");
    const vscodeProcCount = procMap.get("code") || 0;
    const shell = findShell("vscode");
    const installed = Boolean(existsSync(vscodeExe) || vscodeCli || existsSync(vscodeHome));
    const running = vscodeProcCount > 0 || Boolean(shell);
    const extDirs = safeReaddirNames(join(vscodeHome, "extensions"), { onlyDirs: true });

    harnesses.push({
      id: "vscode",
      name: "VS Code",
      category: "editor_harness",
      dimensions: {
        installAndLiveness: makeDimension(
          installed ? "detected" : "unknown",
          running
            ? `已安装且运行中（进程=${vscodeProcCount}，CLI=${Boolean(vscodeCli)}）`
            : (installed ? `检测到本机 VS Code 安装与 CLI（当前未运行）` : "未探测到 VS Code 安装"),
          {
            installed,
            running,
            processCount: vscodeProcCount,
            exePath: existsSync(vscodeExe) ? vscodeExe : null,
            cliPath: vscodeCli || null,
            dataDir: existsSync(vscodeHome) ? vscodeHome : null,
            shellConnected: Boolean(shell),
          },
          [
            existsSync(vscodeExe) ? `exe:${vscodeExe}` : "",
            vscodeCli ? `cli:${vscodeCli}` : "",
            vscodeProcCount > 0 ? `proc:code(${vscodeProcCount})` : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          installed ? "detected" : "unknown",
          installed
            ? "支持独立 Webview 扩展面板或通过浏览器/侧栏访问外骨骼回环工作台；扩展更新需重载窗口"
            : "未探测到 VS Code",
          {
            extensionHostModel: installed ? "vscode_extension_host" : null,
            installedExtensionCount: extDirs.length,
          },
          [extDirs.length > 0 ? `extensions:${extDirs.length}` : ""],
        ),
        sessionAndModelPrimitives: makeDimension(
          shell ? "verified" : "unknown",
          shell
            ? "已接入外骨骼薄壳"
            : "纯编辑器基座本身不直接暴露外骨骼会话中继，需通过 MCP 客户端或已装 AI 扩展接入",
          {
            shellConnected: Boolean(shell),
            mcpHttpEndpoint: "/api/exoskeleton/mcp",
            models: [],
          },
          [],
        ),
        nativeToolsAndDocs: makeDimension(
          vscodeCli ? "detected" : "unknown",
          vscodeCli
            ? `检测到 code CLI 与 ${extDirs.length} 个已装扩展目录`
            : "未检测到 code CLI",
          {
            cliAvailable: Boolean(vscodeCli),
            installedExtensionCount: extDirs.length,
            extensionsSample: extDirs.slice(0, 10),
          },
          [vscodeCli ? "cli:code" : ""],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          installed ? "detected" : "unknown",
          "通过 Streamable-HTTP MCP（POST /api/exoskeleton/mcp）零配置挂载外骨骼 4 颗正交原语",
          {
            shortestPath: "POST /api/exoskeleton/mcp (Streamable-HTTP JSON-RPC 2.0)",
            caveats: ["避免直接写死特定厂商扩展内部 API，优先走标准 MCP 协议"],
          },
          [],
        ),
      },
    });
  }

  // 6. Local Visible Browsers (Edge & Chrome) & CDP 9222 / 19222
  {
    const edgeExe = [
      join(paths.programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(paths.programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    ].find((p) => existsSync(p)) || "";
    const chromeExe = [
      join(paths.programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      join(paths.programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      join(paths.localAppData, "Google", "Chrome", "Application", "chrome.exe"),
    ].find((p) => existsSync(p)) || "";
    const edgeProcCount = procMap.get("msedge") || 0;
    const chromeProcCount = procMap.get("chrome") || 0;
    const cdp9222 = cdpList.find((c) => Number(c?.port) === 9222) || { port: 9222, reachable: false, browser: "", protocolVersion: "" };
    const cdp19222 = cdpList.find((c) => Number(c?.port) === 19222) || { port: 19222, reachable: false, browser: "", protocolVersion: "" };
    const anyCdpUp = Boolean(cdp9222.reachable || cdp19222.reachable || webAiStatus?.connected);
    const anyBrowserInstalled = Boolean(edgeExe || chromeExe);
    const anyBrowserRunning = edgeProcCount > 0 || chromeProcCount > 0;
    const chromeDevtoolsPlugin = pluginById.get("chrome-devtools-plugin") || null;

    harnesses.push({
      id: "browser-cdp",
      name: "Edge & Chrome 可见浏览器 / CDP",
      category: "browser_cdp_bridge",
      dimensions: {
        installAndLiveness: makeDimension(
          anyCdpUp ? "verified" : (anyBrowserInstalled || anyBrowserRunning ? "detected" : "unknown"),
          anyCdpUp
            ? `浏览器在线且 CDP 调试口已连通（9222=${Boolean(cdp9222.reachable)}，19222=${Boolean(cdp19222.reachable)}）`
            : `Edge=${Boolean(edgeExe)}(proc:${edgeProcCount}) / Chrome=${Boolean(chromeExe)}(proc:${chromeProcCount})，CDP 9222=${Boolean(cdp9222.reachable)} / 19222=${Boolean(cdp19222.reachable)}`,
          {
            running: anyBrowserRunning,
            cdpReachable: anyCdpUp,
            edgeInstalled: Boolean(edgeExe),
            edgePath: edgeExe || null,
            edgeProcessCount: edgeProcCount,
            chromeInstalled: Boolean(chromeExe),
            chromePath: chromeExe || null,
            chromeProcessCount: chromeProcCount,
            cdp9222Reachable: Boolean(cdp9222.reachable),
            cdp9222Browser: cdp9222.browser || null,
            cdp19222Reachable: Boolean(cdp19222.reachable),
            cdp19222Browser: cdp19222.browser || null,
          },
          [
            edgeExe ? `edge:${edgeExe}` : "",
            chromeExe ? `chrome:${chromeExe}` : "",
            cdp9222.reachable ? `cdp:9222(${cdp9222.browser || "up"})` : "cdp:9222(down)",
            cdp19222.reachable ? `cdp:19222(${cdp19222.browser || "up"})` : "cdp:19222(down)",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          anyBrowserInstalled ? "detected" : "unknown",
          "仅允许用户可见浏览器窗口（绝不启动无头/隐身绕过模式）；独立工作台 http://127.0.0.1:18956/ 刷新即可即时生效",
          {
            visibleWindowOnly: true,
            standaloneConsoleHost: true,
            captchaOrLoginPolicy: "needs_human_auth_stop",
          },
          ["policy:daemon/browser-web-ai.mjs"],
        ),
        sessionAndModelPrimitives: makeDimension(
          anyCdpUp ? "verified" : (anyBrowserInstalled ? "detected" : "unknown"),
          anyCdpUp
            ? "Web AI CDP 桥已连通，可列标签页并路由至网页 AI"
            : "当前未检测到开放的 CDP 调试端口（9222/19222 均未监听），网页 AI 桥处于待连接状态",
          {
            cdpReady: anyCdpUp,
            webAiConnected: Boolean(webAiStatus?.connected),
            defaultCdpPort: 19222,
            fallbackCdpPort: 9222,
            connectedTabsCount: Array.isArray(webAiStatus?.tabs) ? webAiStatus.tabs.length : 0,
          },
          [anyCdpUp ? "cdp:reachable" : "cdp:not_listening"],
        ),
        nativeToolsAndDocs: makeDimension(
          chromeDevtoolsPlugin || anyBrowserInstalled ? "detected" : "unknown",
          `内置 daemon/browser-web-ai.mjs 原生 WebSocket CDP 桥${chromeDevtoolsPlugin ? " + chrome-devtools-plugin" : ""}`,
          {
            builtinBridgeModule: "daemon/browser-web-ai.mjs",
            chromeDevtoolsPluginInstalled: Boolean(chromeDevtoolsPlugin),
            chromeDevtoolsPluginVersion: chromeDevtoolsPlugin?.version || null,
            adapterDoc: "shells/ADAPTER_KIT.md",
          },
          [chromeDevtoolsPlugin ? `plugin:chrome-devtools-plugin@${chromeDevtoolsPlugin.version || "?"}` : ""],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          anyCdpUp ? "verified" : (anyBrowserInstalled ? "detected" : "unknown"),
          "优先使用带 --remote-debugging-port=19222（或 9222）的可见 Edge/Chrome，遇登录或验证码立即停下交由人类亲手完成",
          {
            shortestPath: "daemon/browser-web-ai.mjs -> CDP 19222/9222",
            caveats: [
              "绝不读取、存储或日志打印浏览器 Cookie / 密码 / 站点 Token",
              "绝不绕过或自动求解任何 CAPTCHA / Cloudflare / 登录墙",
            ],
          },
          [],
        ),
      },
    });
  }

  // 7. ShellMind Mobile Companion & Public Tunnel Truth
  {
    const shellmindProj = projectById.get("shellmind") || null;
    const adbPath = resolveCmd("adb");
    const frpConfigPath = join(paths.exoHome, "frp-config.json");
    const frpConfigRaw = safeReadJson(frpConfigPath);
    const remoteTunnelPath = join(paths.exoHome, "remote-tunnel.json");
    const remoteTunnelExists = existsSync(remoteTunnelPath);
    const frpcProcCount = procMap.get("frpc") || 0;

    const mobileOnline = Boolean(
      Number(relayStatus?.onlineCount || 0) > 0
      || Number(e2eeStreamStatus?.connectedCount || 0) > 0
      || remoteStatus?.mobileConnected,
    );
    const frpEnabled = Boolean(frpStatus?.config?.enabled ?? frpConfigRaw?.enabled);
    const frpRunning = Boolean(frpStatus?.frpc?.running || frpcProcCount > 0);
    const frpReachable = Boolean(frpStatus?.probe?.reachable);
    const publicBaseUrl = clean(frpStatus?.config?.publicBaseUrl || frpConfigRaw?.publicBaseUrl || "", 200);
    const e2eeEnabled = Boolean(remoteStatus?.e2ee?.enabled || remoteTunnelExists);

    harnesses.push({
      id: "shellmind-mobile",
      name: "ShellMind 手机伴侣与公网隧道",
      category: "mobile_companion_and_tunnel",
      dimensions: {
        installAndLiveness: makeDimension(
          mobileOnline || frpReachable ? "verified" : (shellmindProj || frpEnabled || remoteTunnelExists ? "detected" : "unknown"),
          mobileOnline
            ? `手机伴侣在线（relay=${Number(relayStatus?.onlineCount || 0)}，stream=${Number(e2eeStreamStatus?.connectedCount || 0)}）`
            : `源码仓=${shellmindProj ? `v${shellmindProj.version || "?"}` : "未发现"}，ADB=${Boolean(adbPath)}，手机在线=false，frpc运行=${frpRunning}`,
          {
            sourceRepoDetected: Boolean(shellmindProj),
            sourceRepoPath: shellmindProj?.path || null,
            appVersion: shellmindProj?.version || null,
            adbPath: adbPath || null,
            mobileOnline,
            relayOnlineCount: Number(relayStatus?.onlineCount || 0),
            e2eeStreamConnectedCount: Number(e2eeStreamStatus?.connectedCount || 0),
            frpConfigured: frpEnabled || Boolean(publicBaseUrl),
            frpcRunning: frpRunning,
            frpReachable,
            publicBaseUrl: publicBaseUrl || null,
            e2eeEnabled,
          },
          [
            shellmindProj ? `repo:${shellmindProj.path}` : "",
            adbPath ? `adb:${adbPath}` : "",
            frpConfigPath && existsSync(frpConfigPath) ? "config:frp-config.json(redacted)" : "",
            frpcProcCount > 0 ? `proc:frpc(${frpcProcCount})` : "",
          ],
        ),
        uiAndHotReloadBoundary: makeDimension(
          shellmindProj ? "detected" : "unknown",
          shellmindProj
            ? "原生 Android APK 客户端（免 Root + Shizuku/ADB 副屏）；改代码需重新 Gradle 构建并经配对流或 USB 安装"
            : "未探测到本机 ShellMind 源码仓",
          {
            platform: "android",
            hotReloadSupported: false,
            deliveryMechanism: "apk_build_and_pair_offer_or_adb",
          },
          [shellmindProj ? `gradle:${join(shellmindProj.path, "app", "build.gradle")}` : ""],
        ),
        sessionAndModelPrimitives: makeDimension(
          mobileOnline ? "verified" : (e2eeEnabled ? "detected" : "unknown"),
          e2eeEnabled
            ? "支持全双工 E2EE WebSocket（/api/exoskeleton/v1/e2ee/stream）与公网受限门卫双向中转（426 明文硬拦截）"
            : "尚未完成本机 E2EE 隧道初始化",
          {
            e2eeStreamPath: "/api/exoskeleton/v1/e2ee/stream",
            e2eeEnabled,
            relayPendingCommands: Number(relayStatus?.counts?.pending || 0),
            lanUrlCount: Array.isArray(remoteStatus?.lanUrls) ? remoteStatus.lanUrls.length : 0,
            cloudflareRunning: Boolean(remoteStatus?.cloudflare?.running),
            frpIngressListening: Boolean(frpStatus?.ingress?.listening),
          },
          [e2eeEnabled ? "tunnel:exo-e2ee-v1" : ""],
        ),
        nativeToolsAndDocs: makeDimension(
          shellmindProj || existsSync(join(paths.repoRoot, "shells", "REMOTE_RELAY_KIT.md")) ? "detected" : "unknown",
          "具备手机端 DeviceAssetCard 资产卡架构、USB 免 Wi-Fi 点亮副屏与远程加密中转文档",
          {
            remoteRelayDoc: existsSync(join(paths.repoRoot, "shells", "REMOTE_RELAY_KIT.md")) ? "shells/REMOTE_RELAY_KIT.md" : null,
            frpSetupDoc: existsSync(join(paths.repoRoot, "docs", "FRP_ALIYUN_SETUP.md")) ? "docs/FRP_ALIYUN_SETUP.md" : null,
            deviceAssetCardSrc: shellmindProj && existsSync(join(shellmindProj.path, "app", "src", "main", "java", "io", "github", "shellmind", "DeviceAssetCard.java"))
              ? join(shellmindProj.path, "app", "src", "main", "java", "io", "github", "shellmind", "DeviceAssetCard.java")
              : null,
          },
          [],
        ),
        verifiedShortestPathAndCaveats: makeDimension(
          mobileOnline || frpReachable ? "verified" : (e2eeEnabled ? "detected" : "unknown"),
          "同局域网直连或公网 TLS + exo-e2ee-v1 加密隧道；无 Wi-Fi 时走 POST /api/exoskeleton/mobile/usb-ignite",
          {
            shortestPath: "exo://pair -> /api/exoskeleton/v1/e2ee/stream (LAN or frp TLS)",
            caveats: [
              "绝不在资产卡或日志中暴露 frp token、bearer token、E2EE 密钥或 SSH 私钥",
              "公网受限门卫明文请求一律返回 426，支付与隐私操作强制人工确认回执",
            ],
          },
          [],
        ),
      },
    });
  }

  return harnesses;
}

function readPersistedAssetCard(storePath) {
  const raw = safeReadJson(storePath);
  if (!raw || raw.schemaVersion !== ASSET_CARD_SCHEMA_VERSION) return null;
  return raw;
}

/**
 * Empirically scan Exoskeleton's own built-in UI modules, workflow loop panels & hot-reload entries
 * so agents read the asset card first instead of re-grepping the codebase.
 */
function scanExoskeletonBuiltins(repoRoot, verifiedLedger = null) {
  const root = repoRoot !== undefined ? String(repoRoot || "").trim() : DEFAULT_REPO_ROOT;
  const specs = [
    { id: "sidebar-sessions", label: "左侧会话与群聊栏", files: ["daemon/cockpit-client/10-hosts-and-sessions.js", "daemon/cockpit-client/40-view-workbench-and-stages.js"], reuseNote: "直接复用左侧「已连接」会话状态与自建群聊列表，勿在群顶重复造条" },
    { id: "workflow-collab", label: "主脑派活-工人干活-独立验收实时工作流", files: ["daemon/cockpit-client/20-view-overview-blueprint.js", "daemon/surface-routes.mjs", "daemon/team-page.mjs"], reuseNote: "renderCollabStage + surface.taskGlass + 工单看板" },
    { id: "right-workbench", label: "右侧工作台卡片(待确认/任务进度/快照/循环微调)", files: ["daemon/cockpit-client/40-view-workbench-and-stages.js"], reuseNote: "decisions/progress/snapshots/workflow_loop/telemetry" },
    { id: "project-room", label: "多AI群聊与双速度渲染", files: ["daemon/project-room.mjs", "daemon/project-room-page.mjs"], reuseNote: "SSE 实时推送 + 自动已读 + 三句速览 + 待机主指示" },
    { id: "ui-hot-reload", label: "前端免重启热更新与SSE总线", files: ["daemon/server-routes-ui.mjs", "daemon/cockpit-client/80-events-delegated-and-bootstrap.js"], reuseNote: "改前端文件自动推送 ui.updated，免重启后端与壳" },
  ];
  const rootExists = Boolean(root && existsSync(root));
  return specs.map((spec) => {
    const present = rootExists ? spec.files.filter((rel) => existsSync(join(root, rel))) : [];
    const targetFacts = verifiedLedger && typeof verifiedLedger === "object" ? verifiedLedger[spec.id] : null;
    const hasEmpiricalVerified = Boolean(
      targetFacts && typeof targetFacts === "object"
      && Object.values(targetFacts).some((f) => f && f.status === "verified"),
    );
    const hasEmpiricalUnsupported = Boolean(
      !hasEmpiricalVerified && targetFacts && typeof targetFacts === "object"
      && Object.values(targetFacts).some((f) => f && f.status === "unsupported"),
    );
    const allFilesPresent = present.length === spec.files.length && spec.files.length > 0;
    const status = hasEmpiricalVerified
      ? "verified"
      : (hasEmpiricalUnsupported ? "unsupported" : (present.length > 0 ? "detected" : "unknown"));
    return {
      id: spec.id,
      label: spec.label,
      status,
      verified: hasEmpiricalVerified,
      allFilesPresent,
      files: present,
      reuseNote: spec.reuseNote,
    };
  });
}

/**
 * Project full local asset cards into a compact first-screen summary strictly under 2.5KB
 * (2500 bytes UTF-8) for `GET /api/exoskeleton/assets?compact=1` and `manifest?compact=1`.
 */
export function buildCompactAssetSummary(cardData) {
  const c = cardData && typeof cardData === "object" ? cardData : {};
  const rawHarnesses = Array.isArray(c.harnesses) ? c.harnesses : [];
  const rawProjects = Array.isArray(c.projectsAndPlugins?.projects) ? c.projectsAndPlugins.projects : [];
  const rawPlugins = Array.isArray(c.projectsAndPlugins?.installedPlugins) ? c.projectsAndPlugins.installedPlugins : [];
  const rawDrifts = Array.isArray(c.projectsAndPlugins?.driftedPlugins) ? c.projectsAndPlugins.driftedPlugins : [];
  const rawBuiltins = Array.isArray(c.exoskeletonBuiltins) ? c.exoskeletonBuiltins : [];
  const ledger = c.verifiedFacts && typeof c.verifiedFacts === "object" ? c.verifiedFacts : {};
  const vfStats = countVerifiedFacts(ledger);

  const summary = {
    schemaVersion: ASSET_CARD_SCHEMA_VERSION,
    updatedAt: clean(c.updatedAt, 40) || new Date().toISOString(),
    harnesses: rawHarnesses.map((h) => ({
      id: clean(h.id, 32),
      s: clean(h.overallStatus, 16) || "unknown",
      live: h.id === "browser-cdp"
        ? Boolean(h.dimensions?.installAndLiveness?.facts?.cdpReachable)
        : Boolean(h.dimensions?.installAndLiveness?.facts?.running || h.dimensions?.installAndLiveness?.facts?.mobileOnline),
      inst: Boolean(
        h.dimensions?.installAndLiveness?.facts?.installed
        || h.dimensions?.installAndLiveness?.facts?.edgeInstalled
        || h.dimensions?.installAndLiveness?.facts?.chromeInstalled
        || h.dimensions?.installAndLiveness?.facts?.sourceRepoDetected,
      ),
      vf: Object.keys(h.verifiedFacts || {}).length,
    })),
    projects: rawProjects.slice(0, 12).map((p) => ({
      id: clean(p.id, 32),
      st: clean(p.stack, 20),
      v: p.version ? clean(p.version, 24) : null,
    })),
    plugins: {
      count: rawPlugins.length,
      ids: rawPlugins.slice(0, 12).map((p) => clean(p.id, 32)),
      drifts: rawDrifts.slice(0, 10).map((d) => `${clean(d.pluginId, 28)}:${clean(d.installedVersion, 16)}->${clean(d.sourceVersion, 16)}`),
    },
    ...(rawBuiltins.length > 0 ? {
      exoUi: rawBuiltins.map((b) => `${clean(b.id, 20)}:${clean(b.files?.[0] || "", 48)}`),
    } : {}),
    routes: {
      rooms: "/api/exoskeleton/project-room",
      overview: "/api/exoskeleton/mobile/sessions/overview",
      catchup: "/api/exoskeleton/room/catchup",
      timeline: "/api/exoskeleton/room/timeline-v2",
    },
    verifiedFacts: {
      total: vfStats.total,
      verified: vfStats.verifiedCount,
      recent: [],
    },
    endpoint: ASSETS_ROUTE_PATH,
  };

  // Collect up to 6 recent verified facts (compact tag form)
  const flatFacts = [];
  for (const [tid, map] of Object.entries(ledger)) {
    if (!map || typeof map !== "object") continue;
    for (const [fk, entry] of Object.entries(map)) {
      if (!entry || typeof entry !== "object") continue;
      flatFacts.push({
        t: clean(tid, 24),
        k: clean(fk, 40),
        s: clean(entry.status, 14),
        at: clean(entry.verifiedAt, 32),
      });
    }
  }
  flatFacts.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  summary.verifiedFacts.recent = flatFacts.slice(0, 6).map(({ t, k, s }) => `${t}.${k}=${s}`);

  const sanitized = sanitizeAssetPayload(summary);
  const byteSize = () => Buffer.byteLength(JSON.stringify(sanitized), "utf8");

  // Strict progressive pruning to guarantee UTF-8 size < 2.5KB (2500 bytes)
  if (byteSize() > COMPACT_ASSET_SUMMARY_MAX_BYTES) {
    sanitized.verifiedFacts.recent = sanitized.verifiedFacts.recent.slice(0, 3);
  }
  if (byteSize() > COMPACT_ASSET_SUMMARY_MAX_BYTES) {
    sanitized.projects = sanitized.projects.slice(0, 6);
    sanitized.plugins.ids = sanitized.plugins.ids.slice(0, 8);
  }
  if (byteSize() > COMPACT_ASSET_SUMMARY_MAX_BYTES) {
    sanitized.verifiedFacts.recent = [];
    sanitized.projects = sanitized.projects.slice(0, 4);
    sanitized.plugins.ids = sanitized.plugins.ids.slice(0, 5);
    sanitized.plugins.drifts = sanitized.plugins.drifts.slice(0, 5);
  }
  if (byteSize() > COMPACT_ASSET_SUMMARY_MAX_BYTES) {
    delete sanitized.exoUi;
    sanitized.projects = [];
    sanitized.plugins.ids = [];
  }
  return sanitized;
}

/**
 * Load cached persistent local asset cards (`<exoHome>/asset-cards/current.json`)
 * or execute a full empirical rescan and persist atomically.
 * Always preserves existing `verifiedFacts` across refreshes.
 */
export async function loadOrBuildAssetCards(opts = {}) {
  const paths = resolveEnvPaths(opts);
  const forceRefresh = opts.forceRefresh === true;
  const cacheTtlMs = typeof opts.cacheTtlMs === "number" && opts.cacheTtlMs >= 0
    ? opts.cacheTtlMs
    : DEFAULT_CACHE_TTL_MS;

  const existing = readPersistedAssetCard(paths.storePath);
  const existingLedger = normalizeVerifiedFactsLedger(existing?.verifiedFacts);

  if (!forceRefresh && existing && Array.isArray(existing.harnesses) && existing.harnesses.length > 0) {
    const updatedMs = Date.parse(existing.updatedAt || "");
    const freshEnough = cacheTtlMs === 0 || (Number.isFinite(updatedMs) && (Date.now() - updatedMs) < cacheTtlMs);
    if (freshEnough) {
      const sanitizedCached = sanitizeAssetPayload(existing);
      if (!Array.isArray(sanitizedCached.exoskeletonBuiltins) || sanitizedCached.exoskeletonBuiltins.length === 0) {
        sanitizedCached.exoskeletonBuiltins = scanExoskeletonBuiltins(paths.repoRoot, existingLedger);
      }
      sanitizedCached.storePath = paths.storePath;
      sanitizedCached.fromCache = true;
      return sanitizedCached;
    }
  }

  const projectsAndPlugins = scanProjectsAndPlugins(paths, {
    disableLiveHostDiscovery: opts.disableLiveHostDiscovery === true,
  });
  const harnesses = await probeHarnesses(paths, projectsAndPlugins, opts);

  for (const card of harnesses) {
    applyVerifiedFactsToHarness(card, existingLedger[card.id]);
  }

  // Also attach verifiedFacts to matched projects / plugins if recorded against their IDs
  for (const proj of projectsAndPlugins.projects) {
    if (existingLedger[proj.id]) {
      proj.verifiedFacts = { ...existingLedger[proj.id] };
      if (Object.values(proj.verifiedFacts).some((f) => f.status === "verified")) {
        proj.status = "verified";
      }
    }
  }
  for (const plugin of projectsAndPlugins.installedPlugins) {
    if (existingLedger[plugin.id]) {
      plugin.verifiedFacts = { ...existingLedger[plugin.id] };
      if (Object.values(plugin.verifiedFacts).some((f) => f.status === "verified")) {
        plugin.status = "verified";
      }
    }
  }

  const nowIso = new Date().toISOString();
  const exoskeletonBuiltins = scanExoskeletonBuiltins(paths.repoRoot, existingLedger);
  const payload = sanitizeAssetPayload({
    ok: true,
    schemaVersion: ASSET_CARD_SCHEMA_VERSION,
    schema: ASSET_CARD_SCHEMA_NAME,
    updatedAt: nowIso,
    epistemicStates: [...ASSET_FACT_STATES],
    dimensionsOrder: [...HARNESS_DIMENSIONS],
    zeroSecretPolicy: "strict_redacted_no_plaintext_keys_tokens_csrf",
    storePath: paths.storePath,
    fromCache: false,
    harnesses,
    projectsAndPlugins,
    exoskeletonBuiltins,
    verifiedFacts: existingLedger,
  });

  if (opts.persist !== false) {
    atomicWriteJson(paths.storePath, payload);
  }

  return payload;
}

/**
 * Record an empirical verification fact for any harness/project/plugin target and persist
 * atomically into `<exoHome>/asset-cards/current.json`.
 */
export async function recordVerifiedFact(targetId, factKey, status, evidence, opts = {}) {
  const cleanTarget = clean(targetId, 80);
  const cleanFactKey = clean(factKey, 120);
  const cleanStatus = clean(status, 32).toLowerCase();

  if (!cleanTarget || !SAFE_TARGET_ID_RE.test(cleanTarget)) {
    return { ok: false, status: 400, error: "targetId 需为 1-80 位合法标识符（字母、数字、点、短横线、下划线或冒号）" };
  }
  if (!cleanFactKey || !SAFE_FACT_KEY_RE.test(cleanFactKey)) {
    return { ok: false, status: 400, error: "factKey 需为 1-120 位合法实证键名" };
  }
  if (!VALID_STATE_SET.has(cleanStatus)) {
    return { ok: false, status: 400, error: `status 必须为四态之一：${ASSET_FACT_STATES.join(" | ")}` };
  }
  if (evidence === undefined || evidence === null || (typeof evidence === "string" && !evidence.trim())) {
    return { ok: false, status: 400, error: "写入实证结论必须提供非空 evidence 证据说明" };
  }

  const rawDimension = clean(opts.dimension, 60);
  if (rawDimension && !VALID_DIMENSION_SET.has(rawDimension)) {
    return { ok: false, status: 400, error: `dimension 必须为 5 维度之一：${HARNESS_DIMENSIONS.join(" | ")}` };
  }

  const paths = resolveEnvPaths(opts);
  let card = readPersistedAssetCard(paths.storePath);
  if (!card) {
    card = await loadOrBuildAssetCards({ ...opts, forceRefresh: true, persist: false });
  }

  const ledger = normalizeVerifiedFactsLedger(card.verifiedFacts);
  const existingTotal = countVerifiedFacts(ledger).total;
  const targetExists = Boolean(ledger[cleanTarget]?.[cleanFactKey]);
  if (!targetExists && existingTotal >= MAX_VERIFIED_FACTS_TOTAL) {
    return { ok: false, status: 400, error: `实证记录已达上限（${MAX_VERIFIED_FACTS_TOTAL} 条），请覆盖已有条目或清理旧条目` };
  }

  const entry = sanitizeAssetPayload({
    targetId: cleanTarget,
    factKey: cleanFactKey,
    status: cleanStatus,
    evidence,
    ...(rawDimension ? { dimension: rawDimension } : {}),
    ...(opts.note ? { note: String(opts.note) } : {}),
    ...(opts.actor ? { actor: String(opts.actor) } : {}),
    verifiedAt: new Date().toISOString(),
  });

  if (!ledger[cleanTarget]) ledger[cleanTarget] = {};
  ledger[cleanTarget][cleanFactKey] = entry;

  card.verifiedFacts = ledger;
  card.updatedAt = entry.verifiedAt;
  card.fromCache = false;
  card.storePath = paths.storePath;

  if (Array.isArray(card.harnesses)) {
    const targetHarness = card.harnesses.find((h) => h && h.id === cleanTarget);
    if (targetHarness) {
      applyVerifiedFactsToHarness(targetHarness, ledger[cleanTarget]);
    }
  }
  if (Array.isArray(card.projectsAndPlugins?.projects)) {
    const proj = card.projectsAndPlugins.projects.find((p) => p && p.id === cleanTarget);
    if (proj) {
      proj.verifiedFacts = { ...ledger[cleanTarget] };
      const statuses = Object.values(proj.verifiedFacts).map((f) => f?.status);
      if (statuses.includes("verified")) proj.status = "verified";
      else if (statuses.includes("unsupported")) proj.status = "unsupported";
      else proj.status = "detected";
    }
  }
  if (Array.isArray(card.projectsAndPlugins?.installedPlugins)) {
    const plug = card.projectsAndPlugins.installedPlugins.find((p) => p && p.id === cleanTarget);
    if (plug) {
      plug.verifiedFacts = { ...ledger[cleanTarget] };
      const statuses = Object.values(plug.verifiedFacts).map((f) => f?.status);
      if (statuses.includes("verified")) plug.status = "verified";
      else if (statuses.includes("unsupported")) plug.status = "unsupported";
      else plug.status = "detected";
    }
  }
  if (Array.isArray(card.exoskeletonBuiltins)) {
    const builtin = card.exoskeletonBuiltins.find((b) => b && b.id === cleanTarget);
    if (builtin) {
      const statuses = Object.values(ledger[cleanTarget] || {}).map((f) => f?.status);
      const hasVer = statuses.includes("verified");
      builtin.verified = hasVer;
      if (hasVer) builtin.status = "verified";
      else if (statuses.includes("unsupported")) builtin.status = "unsupported";
      else builtin.status = Array.isArray(builtin.files) && builtin.files.length > 0 ? "detected" : "unknown";
    }
  }

  const sanitized = sanitizeAssetPayload(card);
  atomicWriteJson(paths.storePath, sanitized);

  return {
    ok: true,
    entry,
    storePath: paths.storePath,
    compactSummary: buildCompactAssetSummary(sanitized),
    card: sanitized,
  };
}

/**
 * Lightweight read-only helper for manifest fallback when only `exoHome` is provided.
 * Never triggers slow host process/CDP scans if `current.json` does not exist yet.
 */
export function readCachedCompactAssetSummary(exoHome) {
  if (typeof exoHome !== "string" || !exoHome.trim()) return null;
  const storePath = join(resolve(exoHome.trim()), "asset-cards", "current.json");
  const existing = readPersistedAssetCard(storePath);
  if (!existing) return null;
  return buildCompactAssetSummary(existing);
}

/**
 * Create a stateful local asset-card store bound to a daemon's live providers and `exoHome`.
 */
export function createHarnessAssetCardStore(opts = {}) {
  let inflight = null;

  const loadOrBuild = async ({ forceRefresh = false } = {}) => {
    if (!forceRefresh && inflight) return inflight;
    const run = loadOrBuildAssetCards({ ...opts, forceRefresh });
    if (!forceRefresh) inflight = run;
    try {
      return await run;
    } finally {
      if (inflight === run) inflight = null;
    }
  };

  const getCompactSummary = async ({ forceRefresh = false } = {}) => {
    const card = await loadOrBuild({ forceRefresh });
    return buildCompactAssetSummary(card);
  };

  const verifyFact = async ({ targetId, factKey, status, evidence, dimension, note, actor } = {}) => {
    return recordVerifiedFact(targetId, factKey, status, evidence, {
      ...opts,
      dimension,
      note,
      actor,
    });
  };

  return {
    loadOrBuild,
    getCompactSummary,
    verifyFact,
  };
}

/**
 * Mount the 3 local asset-card routes onto WebServer:
 *  - `GET  /api/exoskeleton/assets` (supports `?compact=1`)
 *  - `POST /api/exoskeleton/assets/refresh`
 *  - `POST /api/exoskeleton/assets/verify`
 */
export function mountHarnessAssetCardRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountHarnessAssetCardRoutes requires WebServer.register()");
  }
  const checkAccess = typeof opts.checkAccess === "function"
    ? opts.checkAccess
    : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof opts.readJsonBody === "function" ? opts.readJsonBody : readJsonBodyDefault;
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};

  const store = createHarnessAssetCardStore(opts);

  const reg = (path, methodAllowed, handler) =>
    webServer.register({
      kind: "exact",
      path,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) {
          sendJson(res, gate.status || 403, { ok: false, error: gate.error || "Forbidden" });
          return;
        }
        const method = String(req.method || "GET").toUpperCase();
        if (method !== methodAllowed) {
          res.setHeader?.("allow", methodAllowed);
          sendJson(res, 405, { ok: false, error: `仅支持 ${methodAllowed}，不支持 ${method}` });
          return;
        }
        await handler(req, res);
      },
    });

  const disposers = [
    reg(ASSETS_ROUTE_PATH, "GET", async (req, res) => {
      let compact = false;
      let forceRefresh = false;
      try {
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        const compactRaw = (sp.get("compact") || "").trim().toLowerCase();
        compact = compactRaw === "1" || compactRaw === "true" || compactRaw === "yes";
        const refreshRaw = (sp.get("refresh") || sp.get("force") || "").trim().toLowerCase();
        forceRefresh = refreshRaw === "1" || refreshRaw === "true" || refreshRaw === "yes";
      } catch {
        compact = false;
        forceRefresh = false;
      }
      const card = await store.loadOrBuild({ forceRefresh });
      if (compact) {
        sendJson(res, 200, {
          ok: true,
          compact: true,
          assetCardsSummary: buildCompactAssetSummary(card),
        });
        return;
      }
      sendJson(res, 200, card);
    }),

    reg(ASSETS_REFRESH_ROUTE_PATH, "POST", async (req, res) => {
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      let queryCompact = false;
      try {
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        const cRaw = (sp.get("compact") || "").trim().toLowerCase();
        queryCompact = cRaw === "1" || cRaw === "true" || cRaw === "yes";
      } catch {
        queryCompact = false;
      }
      const wantCompact = queryCompact || body?.compact === true || body?.compact === "1" || body?.compact === "true";
      const card = await store.loadOrBuild({ forceRefresh: true });
      const summary = buildCompactAssetSummary(card);
      emitEvent("assets.refreshed", {
        updatedAt: card.updatedAt,
        harnessCount: Array.isArray(card.harnesses) ? card.harnesses.length : 0,
        driftCount: Number(card.projectsAndPlugins?.driftCount || 0),
      });
      if (wantCompact) {
        sendJson(res, 200, { ok: true, refreshed: true, compact: true, assetCardsSummary: summary });
        return;
      }
      sendJson(res, 200, { ...card, refreshed: true, compactSummary: summary });
    }),

    reg(ASSETS_VERIFY_ROUTE_PATH, "POST", async (req, res) => {
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const result = await store.verifyFact({
        targetId: body?.targetId,
        factKey: body?.factKey,
        status: body?.status,
        evidence: body?.evidence,
        dimension: body?.dimension,
        note: body?.note,
        actor: body?.actor,
      });
      if (!result.ok) {
        sendJson(res, result.status || 400, { ok: false, error: result.error });
        return;
      }
      emitEvent("assets.verified", {
        targetId: result.entry.targetId,
        factKey: result.entry.factKey,
        status: result.entry.status,
        verifiedAt: result.entry.verifiedAt,
      });
      sendJson(res, 200, {
        ok: true,
        entry: result.entry,
        storePath: result.storePath,
        assetCardsSummary: result.compactSummary,
      });
    }),
  ];

  return {
    ...store,
    dispose() {
      for (const d of disposers) {
        try { d?.(); } catch { /* ignore */ }
      }
    },
  };
}
