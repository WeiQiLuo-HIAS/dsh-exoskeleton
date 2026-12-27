/** Precomputed 6-digit mobile pairing pass, remoteWebUrl persistence route, and bootstrapBundle builder. */
import { randomInt } from "node:crypto";
import { hostname } from "node:os";
import { getCachedNetworkInterfaces } from "./net-cache.ts";
import { dirname, join } from "node:path";
import type { HttpRouteContext } from "../../core/contracts.ts";
import { checkRemoteAccess, readJsonBody, sendJson, type ReqLike, type ResLike, type RouterDeps } from "./auth.ts";
import { readPairCodeStateFile, writePairCodeStateFile } from "./pair-code-file.ts";
import { validateRemoteWebUrl } from "./store-helpers.ts";
import type { MobileBootstrapBundle, PrecomputedMobilePass } from "./types.ts";

export const PAIR_CODE_TTL_MS = 5 * 60_000;
export const PAIR_CODE_RENEW_THRESHOLD_MS = 90_000;
export const PAIR_CODE_MAX_ATTEMPTS = 5;

const PAIR_CODE_STORE_KEY = Symbol.for("dsh-workbench-v2.mobile-pair-code-store");
const MOBILE_HUB_KEY = Symbol.for("dsh-workbench-v2.mobile-companion.hub");
const VIRTUAL_NIC_RE =
  /vethernet|wsl|hyper-v|docker|vbox|vmware|virtual|loopback|tun|tap|wintun|zerotier|tailscale|wireguard|clash|mihomo|sing-box|meta|radmin|hamachi|vpn|nekobox|v2ray|shadowsocks|openvpn|nordlynx|proton/i;

export interface PairingCodeSession {
  code: string;
  createdAt: string;
  expiresAt: number;
  failedAttempts: number;
  maxAttempts: number;
  precomputed?: boolean;
}

interface SharedPairCodeStore {
  session: PairingCodeSession | null;
  lastInvalidatedCode: string;
}

function getPairCodeStore(): SharedPairCodeStore {
  const g = globalThis as Record<symbol, unknown>;
  const existing = g[PAIR_CODE_STORE_KEY];
  if (existing && typeof existing === "object") return existing as SharedPairCodeStore;
  const created: SharedPairCodeStore = { session: null, lastInvalidatedCode: "" };
  g[PAIR_CODE_STORE_KEY] = created;
  return created;
}

function syncHubPairingSession(session: PairingCodeSession | null): void {
  const hub = (globalThis as Record<symbol, unknown>)[MOBILE_HUB_KEY];
  if (hub && typeof hub === "object") {
    (hub as { pairingCodeSession?: PairingCodeSession | null }).pairingCodeSession = session;
  }
}

function readHubPairingSession(): PairingCodeSession | null {
  const hub = (globalThis as Record<symbol, unknown>)[MOBILE_HUB_KEY];
  if (hub && typeof hub === "object") {
    const sess = (hub as { pairingCodeSession?: PairingCodeSession | null }).pairingCodeSession;
    if (sess && typeof sess === "object" && typeof sess.code === "string") return sess;
  }
  return null;
}

function generateFreshSixDigitCode(avoid: Set<string>): string {
  for (let i = 0; i < 8; i += 1) {
    const candidate = String(randomInt(0, 1_000_000)).padStart(6, "0");
    if (!avoid.has(candidate)) return candidate;
  }
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function resolvePairCodeStateFile(deps: RouterDeps): string {
  const storePath = deps?.store?.filePath;
  return typeof storePath === "string" && storePath.trim() ? join(dirname(storePath), "pair-code-session.json") : "";
}

/**
 * Ensure a valid precomputed 6-digit pairing code is always ready.
 * Smoothly extends expiration in-place when nearing expiry and syncs through `pair-code-session.json` across processes.
 */
export function ensurePrecomputedPairCode(opts?: {
  now?: number;
  forceNew?: boolean;
  excludeCode?: string;
  stateFilePath?: string;
}): { code: string; expiresAt: string; expiresInSec: number; renewed: boolean } {
  const now = typeof opts?.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now();
  const stateFilePath = typeof opts?.stateFilePath === "string" ? opts.stateFilePath.trim() : "";
  const store = getPairCodeStore();
  const disk = stateFilePath ? readPairCodeStateFile(stateFilePath) : null;
  if (disk) {
    if (disk.lastInvalidatedCode) store.lastInvalidatedCode = disk.lastInvalidatedCode;
    store.session = disk.session;
    syncHubPairingSession(disk.session);
  }
  let sess = disk ? disk.session : (store.session ?? readHubPairingSession());
  const exclude = typeof opts?.excludeCode === "string" ? opts.excludeCode.trim() : "";

  if (
    !opts?.forceNew &&
    sess &&
    sess.failedAttempts < sess.maxAttempts &&
    now <= sess.expiresAt &&
    (!exclude || sess.code !== exclude)
  ) {
    let renewed = false;
    if (sess.expiresAt - now <= PAIR_CODE_RENEW_THRESHOLD_MS && sess.failedAttempts === 0) {
      sess.expiresAt = now + PAIR_CODE_TTL_MS;
      renewed = true;
    }
    store.session = sess;
    syncHubPairingSession(sess);
    if (stateFilePath && (renewed || !disk?.session)) {
      writePairCodeStateFile(stateFilePath, { session: sess, lastInvalidatedCode: store.lastInvalidatedCode, updatedAt: now });
    }
    return {
      code: sess.code,
      expiresAt: new Date(sess.expiresAt).toISOString(),
      expiresInSec: Math.max(1, Math.round((sess.expiresAt - now) / 1000)),
      renewed,
    };
  }

  const avoid = new Set<string>();
  if (exclude) avoid.add(exclude);
  if (store.lastInvalidatedCode) avoid.add(store.lastInvalidatedCode);
  if (opts?.forceNew && sess?.code) avoid.add(sess.code);

  sess = {
    code: generateFreshSixDigitCode(avoid),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + PAIR_CODE_TTL_MS,
    failedAttempts: 0,
    maxAttempts: PAIR_CODE_MAX_ATTEMPTS,
    precomputed: true,
  };
  store.session = sess;
  syncHubPairingSession(sess);
  if (stateFilePath) {
    writePairCodeStateFile(stateFilePath, { session: sess, lastInvalidatedCode: store.lastInvalidatedCode, updatedAt: now });
  }
  return {
    code: sess.code,
    expiresAt: new Date(sess.expiresAt).toISOString(),
    expiresInSec: Math.round(PAIR_CODE_TTL_MS / 1000),
    renewed: true,
  };
}

export function resolveDesktopHostName(): string {
  try {
    const raw = hostname().trim();
    return raw ? raw.slice(0, 64) : "Exoskeleton-PC";
  } catch {
    return "Exoskeleton-PC";
  }
}

function isPrivateLanIpv4(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return (a === 192 && b === 168) || a === 10 || (a === 172 && b >= 16 && b <= 31);
}

function findBestPrivateIpv4(): string {
  try {
    const ranked: Array<{ score: number; ip: string }> = [];
    for (const [name, entries] of Object.entries(getCachedNetworkInterfaces())) {
      if (!Array.isArray(entries)) continue;
      const isVirtual = VIRTUAL_NIC_RE.test(name);
      const isWifi = /wi-?fi|wlan|wireless|无线/i.test(name);
      const isEth = /ethernet|eth|en\d|以太网/i.test(name);
      for (const item of entries) {
        if (!item || item.internal || item.family !== "IPv4" || !isPrivateLanIpv4(item.address)) continue;
        let score = isVirtual ? -100 : 100;
        if (isWifi) score += 40;
        else if (isEth) score += 25;
        if (item.address.startsWith("192.168.")) score += 10;
        ranked.push({ score, ip: item.address });
      }
    }
    ranked.sort((a, b) => b.score - a.score || a.ip.localeCompare(b.ip));
    return ranked[0]?.ip || "";
  } catch {
    return "";
  }
}

function readMobileSlice(deps: RouterDeps): Record<string, unknown> {
  try {
    const contrib = deps.chassis.getStateContributions?.()?.mobileCompanion;
    const raw = typeof contrib === "function" ? contrib() : undefined;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  } catch { /* isolate optional drop-in slice */ }
  return {};
}

function extractPortFromUrl(raw: string): number {
  try {
    const u = new URL(raw);
    const p = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    return Number.isInteger(p) && p > 0 && p <= 65535 ? p : 0;
  } catch {
    return 0;
  }
}

export function resolvePreferredLanUrl(deps: RouterDeps, mobileSlice?: Record<string, unknown>): string {
  const slice = mobileSlice ?? readMobileSlice(deps);
  const listening = slice.lanListening === true;
  const candidateUrls = Array.isArray(slice.candidateUrls) ? slice.candidateUrls : [];
  if (listening && typeof candidateUrls[0] === "string" && candidateUrls[0].trim()) {
    try { return new URL(candidateUrls[0].trim()).origin; } catch { /* fallback below */ }
  }
  const activePort = listening && typeof slice.lanPort === "number" && slice.lanPort > 0 ? slice.lanPort : 0;
  const cfgPort = deps.store.getConfig().lanPort;
  const apiPort = extractPortFromUrl(deps.getApiBase() || "");
  const port = activePort || (typeof cfgPort === "number" && cfgPort > 0 ? cfgPort : 0) || apiPort || 8952;
  const ip = findBestPrivateIpv4();
  return ip ? `http://${ip}:${port}` : `http://127.0.0.1:${port}`;
}

export function buildPrecomputedMobilePass(
  deps: RouterDeps,
  opts?: { forceNew?: boolean; excludeCode?: string; now?: number },
): PrecomputedMobilePass {
  const pass = ensurePrecomputedPairCode({ ...opts, stateFilePath: resolvePairCodeStateFile(deps) });
  const cfg = deps.store.getConfig();
  return {
    precomputedPairCode: pass.code,
    precomputedExpiresAt: pass.expiresAt,
    expiresInSec: pass.expiresInSec,
    hostName: resolveDesktopHostName(),
    lanUrl: resolvePreferredLanUrl(deps),
    remoteWebUrl: cfg.remoteWebUrl || "",
  };
}

export function buildMobileBootstrapBundle(
  deps: RouterDeps,
  opts?: { excludeCode?: string; now?: number },
): { bootstrapBundle: MobileBootstrapBundle; expiresAt: string } {
  const pass = buildPrecomputedMobilePass(deps, opts);
  return {
    bootstrapBundle: {
      hostName: pass.hostName,
      lanUrl: pass.lanUrl,
      apiToken: deps.store.revealToken(),
      remoteWebUrl: pass.remoteWebUrl,
      precomputedPairCode: pass.precomputedPairCode,
    },
    expiresAt: pass.precomputedExpiresAt,
  };
}

export function buildMobileStatusPayload(deps: RouterDeps): Record<string, unknown> {
  const slice = readMobileSlice(deps);
  const pass = buildPrecomputedMobilePass(deps);
  const link = slice.companionLinkState && typeof slice.companionLinkState === "object"
    ? (slice.companionLinkState as Record<string, unknown>) : {};
  const dev = slice.mobileDevice && typeof slice.mobileDevice === "object"
    ? (slice.mobileDevice as Record<string, unknown>) : {};
  const mounted = Object.keys(slice).length > 0;
  const status = mounted ? String(link.status || (dev.online ? "connected" : "unpaired")) : "unpaired";
  return {
    ok: true,
    mounted,
    status,
    online: status === "connected" || Boolean(dev.online),
    lanListening: slice.lanListening === true,
    lanPort: typeof slice.lanPort === "number" ? slice.lanPort : 0,
    candidateUrls: Array.isArray(slice.candidateUrls) ? slice.candidateUrls : [],
    hostName: pass.hostName,
    lanUrl: pass.lanUrl,
    remoteWebUrl: pass.remoteWebUrl,
    precomputedPairCode: pass.precomputedPairCode,
    precomputedExpiresAt: pass.precomputedExpiresAt,
    precomputedExpiresInSec: pass.expiresInSec,
    knownDevices: Array.isArray(slice.knownDevices) ? slice.knownDevices : [],
    pendingPairRequests: Array.isArray(slice.pendingPairRequests) ? slice.pendingPairRequests : [],
    ...(mounted ? { companionLinkState: link, mobileDevice: dev } : {}),
  };
}

export function registerMobilePassRoutes(deps: RouterDeps): void {
  const { chassis, store } = deps;
  const guard = (
    method: "GET" | "POST",
    opts: { loopbackOnly?: boolean },
    fn: (ctx: HttpRouteContext, req: ReqLike, res: ResLike) => Promise<void> | void,
  ) => async (ctx: HttpRouteContext) => {
    const req = ctx.req as ReqLike;
    const res = ctx.res as ResLike;
    if (String(req?.method ?? "GET").toUpperCase() !== method) {
      res.setHeader?.("allow", method);
      sendJson(res, 405, { ok: false, error: `请求方式不对，请使用 ${method}。` });
      return;
    }
    const gate = checkRemoteAccess(req, store, opts);
    if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.message }); return; }
    await fn(ctx, req, res);
  };

  // Precompute a ready 6-digit pairing code immediately on service startup.
  ensurePrecomputedPairCode({ stateFilePath: resolvePairCodeStateFile(deps) });

  chassis.registerRoute?.("/mobile/status", guard("GET", {}, (_ctx, _req, res) => {
    sendJson(res, 200, buildMobileStatusPayload(deps));
  }));

  chassis.registerRoute?.("/mobile/precomputed-pass", guard("GET", {}, (ctx, _req, res) => {
    const refreshParam = ctx.url?.searchParams?.get("refresh")?.trim().toLowerCase() || "";
    const forceNew = refreshParam === "1" || refreshParam === "true";
    sendJson(res, 200, { ok: true, ...buildPrecomputedMobilePass(deps, { forceNew }) });
  }));

  chassis.registerRoute?.("/mobile/remote-web-url", guard("POST", { loopbackOnly: true }, async (_ctx, req, res) => {
    let body: Record<string, unknown> = {};
    try { body = await readJsonBody(req, 64 * 1024); } catch (err) {
      const msg = err instanceof Error ? err.message : "请求体不是合法 JSON";
      sendJson(res, msg.includes("上限") ? 413 : 400, { ok: false, error: msg });
      return;
    }
    const rawUrl = body.remoteWebUrl !== undefined ? body.remoteWebUrl : (body.url !== undefined ? body.url : "");
    let validated = "";
    try { validated = validateRemoteWebUrl(rawUrl); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const next = store.updateConfig({ remoteWebUrl: validated });
    chassis.emit("remote.updated", { remoteWebUrl: next.remoteWebUrl || "", at: next.updatedAt });
    sendJson(res, 200, { ok: true, ...buildPrecomputedMobilePass(deps) });
  }));

  chassis.registerRoute?.("/mobile/bootstrap-bundle", guard("GET", {}, (_ctx, _req, res) => {
    const built = buildMobileBootstrapBundle(deps);
    sendJson(res, 200, { ok: true, bootstrapBundle: built.bootstrapBundle, expiresAt: built.expiresAt });
  }));
}
