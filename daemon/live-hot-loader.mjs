/**
 * On-demand zero-restart hot loader for Exoskeleton UI & capability copy (`daemon/live-hot-loader.mjs`).
 *
 * Design guarantees:
 *  - Zero overhead in packaged/production installs (`.asar`, `resources/core`, `.staged/core`):
 *    no `fs.watch`, no `statSync`, no dynamic `import()`.
 *  - In source/dev mode (and isolated temp copies in tests), watches file `(mtimeNs, size)` signatures
 *    and busts Node ESM transitive import caches via `node:module` `registerHooks` scoped strictly to
 *    whitelisted UI/copy relative imports carrying `?exo_hot=<token>`.
 *  - Fault-isolated: transient mid-save syntax errors in `.mjs` modules or `cockpit-client/*.js`
 *    fragments never crash the daemon and cleanly fall back to the last known good snapshot until
 *    the file is fixed and saved again.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

export const HOT_QUERY_PARAM = "exo_hot";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const requireLocal = createRequire(import.meta.url);
const { nativeImport: nativeDynamicImport } = requireLocal("./live-hot-import.cjs");

const STATIC_PACKAGED_PATH_PATTERNS = [
  /\.asar(?:\/|$)/i,
  /(?:^|\/)resources\/core(?:\/|$)/i,
  /(?:^|\/)\.staged\/core(?:\/|$)/i,
];

const HOT_PROPAGATED_BASENAMES = new Set([
  "standalone-ui.mjs",
  "cockpit-styles.mjs",
  "cockpit-styles-base.mjs",
  "cockpit-styles-views.mjs",
  "cockpit-styles-live.mjs",
  "cockpit-styles-tokens.mjs",
  "cockpit-script.mjs",
  "cockpit-script-views.mjs",
  "ui-error-humanizer.mjs",
  "project-room-page.mjs",
  "project-room-styles.mjs",
  "thought-view.mjs",
  "mobile-report-panel.mjs",
  "team-page.mjs",
  "team-page-client.mjs",
  "team-swarm-page.mjs",
  "peek-ui.mjs",
  "peek-attachments.mjs",
  "capability-registry.mjs",
]);

const NEVER_HOT_PROPAGATE_BASENAMES = new Set([
  "server.mjs",
  "server-helpers.mjs",
  "single-instance-gate.mjs",
  "host-execution.mjs",
  "e2ee-stream.mjs",
  "session-relay.mjs",
  "remote-tunnel.mjs",
]);

let hotHookInstalled = false;
let hotLoadSeq = 0;

/**
 * Determine whether a daemon source directory is eligible for live hot-reloading.
 * Packaged / asar snapshots return `false` by default so production users pay zero runtime overhead.
 */
export function isHotReloadableDir(dir, env = process.env) {
  if (typeof dir !== "string" || !dir.trim()) return false;
  if (env?.EXO_DISABLE_HOT_RELOAD === "1") return false;
  const resolved = resolve(dir.trim());
  if (!existsSync(resolved)) return false;
  if (env?.EXO_FORCE_HOT_RELOAD === "1") return true;
  const norm = resolved.replace(/\\/g, "/");
  for (const pat of STATIC_PACKAGED_PATH_PATTERNS) {
    if (pat.test(norm)) return false;
  }
  return true;
}

/**
 * Register additional relative `.mjs` module basenames allowed to inherit `?exo_hot=`
 * during transitive hot module imports.
 */
export function registerHotPropagatedFiles(relFiles = []) {
  for (const rel of relFiles) {
    if (typeof rel !== "string" || !rel.trim()) continue;
    const base = basename(rel.trim().replace(/\\/g, "/")).toLowerCase();
    if (base && base.endsWith(".mjs") && !NEVER_HOT_PROPAGATE_BASENAMES.has(base)) {
      HOT_PROPAGATED_BASENAMES.add(base);
    }
  }
}

/**
 * Lazily install a lightweight synchronous Node ESM resolve hook so `?exo_hot=<token>`
 * propagates from hot-reloaded UI entry modules to their whitelisted local `.mjs` children
 * (e.g. `standalone-ui.mjs` -> `cockpit-styles.mjs` -> `cockpit-styles-tokens.mjs`).
 * Zero impact on normal imports without `?exo_hot=`.
 */
export function installHotImportHook() {
  if (hotHookInstalled) return true;
  hotHookInstalled = true;
  if (typeof registerHooks !== "function") return false;
  try {
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const res = nextResolve(specifier, context);
        const parentUrl = context?.parentURL;
        if (!parentUrl || !parentUrl.includes(`${HOT_QUERY_PARAM}=`)) return res;
        if (typeof specifier !== "string" || !specifier.startsWith("./")) return res;
        if (!res?.url || !res.url.startsWith("file:")) return res;
        const cleanTargetPath = res.url.split("?")[0];
        const targetBase = cleanTargetPath.slice(cleanTargetPath.lastIndexOf("/") + 1).toLowerCase();
        if (!HOT_PROPAGATED_BASENAMES.has(targetBase) || NEVER_HOT_PROPAGATE_BASENAMES.has(targetBase)) {
          return res;
        }
        const match = parentUrl.match(new RegExp(`[?&](${HOT_QUERY_PARAM}=[^&#]+)`));
        if (!match || res.url.includes(`${HOT_QUERY_PARAM}=`)) return res;
        const sep = res.url.includes("?") ? "&" : "?";
        return { ...res, url: `${res.url}${sep}${match[1]}` };
      },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Compute a high-precision `(mtimeNs, size)` signature across a list of relative files.
 */
export function computeFilesSignature(baseDir, relFiles) {
  let sig = "";
  let maxMtimeMs = 0;
  for (const rel of relFiles) {
    try {
      const st = statSync(join(baseDir, rel), { bigint: true });
      const mtimeMs = Number(st.mtimeNs / 1_000_000n);
      if (mtimeMs > maxMtimeMs) maxMtimeMs = mtimeMs;
      sig += `${rel}:${st.mtimeNs.toString()}:${st.size.toString()}|`;
    } catch {
      sig += `${rel}:0:0|`;
    }
  }
  return { sig, maxMtimeMs };
}

/**
 * Syntax-validate classic inline client JS fragments (e.g. `daemon/cockpit-client/*.js`)
 * using `node:vm` compilation (compile-only, never executes code).
 * Caches per-file validation by `(mtimeNs, size)` so unchanged files cost zero compile time.
 */
export function createClientScriptValidator(baseDir) {
  const fileCheckCache = new Map();

  return function validateClientScripts(relFiles) {
    for (const rel of relFiles) {
      const fullPath = join(baseDir, rel);
      let fileSig = "0:0";
      try {
        const st = statSync(fullPath, { bigint: true });
        fileSig = `${st.mtimeNs.toString()}:${st.size.toString()}`;
      } catch (err) {
        return { ok: false, file: rel, error: err instanceof Error ? err.message : String(err) };
      }
      const cached = fileCheckCache.get(rel);
      if (cached && cached.sig === fileSig) {
        if (!cached.ok) return { ok: false, file: rel, error: cached.error };
        continue;
      }
      try {
        const src = readFileSync(fullPath, "utf8");
        // Fragments live inside renderCockpitScript's IIFE; wrapping verifies full JS syntax without executing.
        new vm.Script(`(function () {\n${src}\n});`, { filename: rel });
        fileCheckCache.set(rel, { sig: fileSig, ok: true, error: "" });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        fileCheckCache.set(rel, { sig: fileSig, ok: false, error: msg });
        return { ok: false, file: rel, error: msg };
      }
    }
    return { ok: true, file: "", error: "" };
  };
}

/**
 * Create a fault-tolerant, zero-overhead-when-disabled hot module loader.
 *
 * @template T
 * @param {{
 *   baseDir?: string;
 *   entryRel: string;
 *   depFiles?: readonly string[];
 *   clientScriptFiles?: readonly string[];
 *   extract: (mod: Record<string, unknown>) => T | null | undefined;
 *   fallback: T;
 *   enabled?: boolean;
 *   loadInitialFromBaseDir?: boolean;
 * }} opts
 */
export function createHotModuleLoader(opts) {
  const baseDir = resolve(opts.baseDir || DAEMON_DIR);
  const entryRel = String(opts.entryRel || "").trim();
  const fullPath = join(baseDir, entryRel);
  const depFiles = Array.isArray(opts.depFiles) && opts.depFiles.length > 0 ? [...opts.depFiles] : [entryRel];
  const clientScriptFiles = Array.isArray(opts.clientScriptFiles) ? [...opts.clientScriptFiles] : [];
  const extract = opts.extract;
  const enabled = typeof opts.enabled === "boolean" ? opts.enabled : isHotReloadableDir(baseDir);

  if (!enabled) {
    return {
      isEnabled: () => false,
      getSync: () => opts.fallback,
      getLatest: async () => opts.fallback,
      isClientHealthy: () => true,
      getLastError: () => null,
      getReloadCount: () => 0,
    };
  }

  registerHotPropagatedFiles(depFiles);
  installHotImportHook();

  const validateClientScripts = clientScriptFiles.length > 0
    ? createClientScriptValidator(baseDir)
    : null;

  let currentValue = opts.fallback;
  let needsInitialLoad = Boolean(opts.loadInitialFromBaseDir);
  let lastLoadedSig = needsInitialLoad ? "" : computeFilesSignature(baseDir, depFiles).sig;
  let lastFailedSig = "";
  let lastClientSig = "";
  let clientHealthy = true;
  let lastError = null;
  let reloadCount = 0;
  let pendingLoad = null;

  function checkClientHealth() {
    if (!validateClientScripts || clientScriptFiles.length === 0) {
      clientHealthy = true;
      return true;
    }
    const { sig } = computeFilesSignature(baseDir, clientScriptFiles);
    if (sig === lastClientSig) return clientHealthy;
    const verdict = validateClientScripts(clientScriptFiles);
    lastClientSig = sig;
    clientHealthy = verdict.ok;
    if (!verdict.ok) {
      lastError = new SyntaxError(`Hot client script syntax error in ${verdict.file}: ${verdict.error}`);
    } else if (lastError && String(lastError.message || "").includes("Hot client script syntax error")) {
      lastError = null;
    }
    return clientHealthy;
  }

  async function refreshOnce() {
    checkClientHealth();
    const { sig: nextSig, maxMtimeMs } = computeFilesSignature(baseDir, depFiles);
    if (!needsInitialLoad && nextSig === lastLoadedSig) {
      return currentValue;
    }
    if (!needsInitialLoad && nextSig === lastFailedSig) {
      return currentValue;
    }
    if (pendingLoad) return pendingLoad;

    pendingLoad = (async () => {
      try {
        const token = `${maxMtimeMs || Date.now()}-${++hotLoadSeq}`;
        const modUrl = `${pathToFileURL(fullPath).href}?${HOT_QUERY_PARAM}=${token}&t=${maxMtimeMs || Date.now()}`;
        const mod = await nativeDynamicImport(modUrl);
        const extracted = extract(mod);
        if (extracted !== null && extracted !== undefined) {
          currentValue = extracted;
          lastLoadedSig = nextSig;
          lastFailedSig = "";
          needsInitialLoad = false;
          reloadCount += 1;
          if (clientHealthy) lastError = null;
        } else {
          lastFailedSig = nextSig;
          lastError = new Error(`Hot module ${entryRel} did not export expected symbol`);
        }
      } catch (err) {
        // Keep last known good snapshot on transient mid-save syntax/runtime error.
        lastFailedSig = nextSig;
        lastError = err instanceof Error ? err : new Error(String(err));
      } finally {
        pendingLoad = null;
      }

      // If the file changed again while loading, pick up the newest version immediately.
      const afterSig = computeFilesSignature(baseDir, depFiles).sig;
      if (afterSig !== nextSig && afterSig !== lastLoadedSig && afterSig !== lastFailedSig) {
        return refreshOnce();
      }
      return currentValue;
    })();
    return pendingLoad;
  }

  return {
    isEnabled: () => true,
    getSync: () => currentValue,
    getLatest: refreshOnce,
    isClientHealthy: () => {
      checkClientHealth();
      return clientHealthy;
    },
    getLastError: () => lastError,
    getReloadCount: () => reloadCount,
  };
}
