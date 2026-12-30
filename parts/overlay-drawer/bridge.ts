import type { RegisteredRoute } from "../../core/contracts.ts";
import {
  allowMethod as allow,
  checkLocalBridgeAccess,
  injectApiPrefixScript,
  isRecord,
  normalizeCursorBody,
  parseBridgeUrl as parseUrl,
  readBridgeJsonBody as readJsonBody,
  sendError,
  sendJson,
} from "./access.ts";
import { createEventStream } from "./events.ts";

/** Browser bridge prefix shared by the overlay client and the host backend. */
export const API_PREFIX = "/api/workbench-v2";

type Req = any;
type Res = any;
type HostEventCtx = {
  on?: (event: string, listener: (...args: any[]) => unknown) => unknown;
};
export type WebServer = {
  register: (route: {
    kind: "exact" | "prefix";
    path: string;
    auth?: "anonymous" | "required";
    handler: (req: Req, res: Res) => unknown;
  }) => unknown;
  tapIndex?: (transform: (html: string) => string) => unknown;
  ctx?: HostEventCtx;
};

export type BridgeDeps = {
  /** Optional host Cordis context for `webserver/index-inject` (Electron & static worker index injection). */
  ctx?: HostEventCtx;
  getState: (req?: Req, url?: URL) => unknown | Promise<unknown>;
  handleSurface: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  listParts: (req?: Req, url?: URL) => unknown | Promise<unknown>;
  onEvent: any;
  resolveWorkspaceKey?: (url: URL) => string;
  signal?: AbortSignal;
  onClientsChanged?: (count: number) => void;
  togglePart?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  getConfig?: (req?: Req, url?: URL) => unknown | Promise<unknown>;
  updateConfig?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  refreshModels?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  bindProject?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  invokeTool?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  /** Emit one workbench event on the chassis serving the request (used by POST /cursor). */
  emitEvent?: (event: string, payload: unknown, url?: URL) => unknown;
  /** Disk truth for the browser bundle; served verbatim at GET /client-bundle.js. */
  clientBundle?: () => { source: string; hash?: string } | string | null;
  /** Disk hash of the shipped bundle, attached to /state so a stale page can self-heal. */
  getClientBundleHash?: () => string;
  /** Human-triggered reload entry (POST /reload): status / hot / restart / cancel. */
  reloadHost?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>;
  /** Dynamic part-contributed routes mounted under API_PREFIX + suffix (e.g. /preview). */
  extraRoutes?: () => RegisteredRoute[];
  /** Optional SSE heartbeat comment interval in ms (defaults to 22000ms). */
  sseHeartbeatMs?: number;
};

const apiScript = (html: string): string => injectApiPrefixScript(html, API_PREFIX);

/** Register the JSON + SSE overlay, dynamic part routes, and human control routes on DSH webServer. */
export function mountWebServerBridge(
  webServer: WebServer,
  deps: BridgeDeps,
): { paths: string[]; dispose: () => void } {
  if (typeof webServer?.register !== "function") {
    throw new TypeError("mountWebServerBridge requires webServer.register");
  }
  const disposers: Array<() => void> = [];
  const events = createEventStream(deps);

  const postRoute = (fn?: (body: Record<string, unknown>, req?: Req, url?: URL) => unknown | Promise<unknown>) =>
    async (req: Req, res: Res) => {
      if (!allow(req, res, "POST")) return;
      if (!fn) { sendError(res, 501, "Handler not configured"); return; }
      sendJson(res, 200, (await fn(await readJsonBody(req), req, parseUrl(req))) ?? { ok: true });
    };

  const configHandler = async (req: Req, res: Res): Promise<void> => {
    const m = (req.method ?? "GET").toUpperCase();
    const url = parseUrl(req);
    if (m === "GET") { sendJson(res, 200, deps.getConfig ? await deps.getConfig(req, url) : {}); return; }
    if (m === "POST") {
      if (!deps.updateConfig) { sendError(res, 501, "Config update not configured"); return; }
      sendJson(res, 200, (await deps.updateConfig(await readJsonBody(req), req, url)) ?? { ok: true });
      return;
    }
    res.setHeader?.("allow", "GET, POST");
    sendJson(res, 405, { error: `Method ${m} not allowed` });
  };

  const entries: Array<[string, (req: Req, res: Res) => unknown, "exact" | "prefix"]> = [
    ["/state", async (req, res) => {
      if (!allow(req, res, "GET")) return;
      const url = parseUrl(req);
      const wsKey = deps.resolveWorkspaceKey ? deps.resolveWorkspaceKey(url) : "";
      const raw = await deps.getState(req, url);
      const body = events.recordState(wsKey, raw);
      // Disk truth: a page whose CLIENT_BUNDLE_HASH differs from this swaps itself in place.
      const clientHash = typeof deps.getClientBundleHash === "function" ? deps.getClientBundleHash() : "";
      if (isRecord(body) && clientHash) body.clientBundleHash = clientHash;
      sendJson(res, 200, body);
    }, "exact"],
    ["/parts", async (req, res) => { if (allow(req, res, "GET")) sendJson(res, 200, await deps.listParts(req, parseUrl(req))); }, "exact"],
    ["/surface", postRoute(deps.handleSurface), "exact"],
    ["/events", events.eventsHandler, "exact"],
    ["/parts/toggle", postRoute(deps.togglePart), "exact"],
    ["/config", configHandler, "exact"],
    ["/refresh-models", postRoute(deps.refreshModels), "exact"],
    ["/bind", postRoute(deps.bindProject), "exact"],
    ["/tool", postRoute(deps.invokeTool), "exact"],
    ["/cursor", postRoute((body, _req, url) => {
      if (typeof deps.emitEvent !== "function") return { ok: false, error: "Cursor channel not configured" };
      const payload = normalizeCursorBody(body);
      deps.emitEvent("agent.cursor", payload, url);
      return { ok: true };
    }), "exact"],
    ["/client-bundle.js", (req: Req, res: Res) => {
      if (!allow(req, res, "GET")) return;
      const bundle = typeof deps.clientBundle === "function" ? deps.clientBundle() : null;
      const source = typeof bundle === "string" ? bundle : bundle && typeof bundle.source === "string" ? bundle.source : "";
      const hash = bundle && typeof bundle === "object" && typeof bundle.hash === "string" ? bundle.hash : "";
      if (!source) { sendError(res, 404, "client bundle not built"); return; }
      res.statusCode = 200;
      res.setHeader?.("content-type", "application/javascript; charset=utf-8");
      res.setHeader?.("cache-control", "no-store");
      if (hash) res.setHeader?.("x-workbench-client-hash", hash);
      res.end?.(source);
    }, "exact"],
    ["/reload", postRoute(deps.reloadHost), "exact"],
  ];

  const reserved = new Set(entries.map(([s]) => s));
  /* A hot-reloadable part may take over `/reload`: the built-in handler is only the honest
     fallback for builds where host-reloader is not mounted (e.g. the part was disabled). */
  const OVERRIDABLE = new Set(["/reload"]);
  for (const route of deps.extraRoutes?.() ?? []) {
    const suffix = route.suffix.startsWith("/") ? route.suffix : `/${route.suffix}`;
    const kind: "exact" | "prefix" = route.kind === "prefix" ? "prefix" : "exact";
    const handler = (req: Req, res: Res): unknown => {
      if (!suffix.startsWith("/remote/") && suffix !== "/remote") {
        const m = String(req?.method ?? "GET").toUpperCase();
        const gate = checkLocalBridgeAccess(req, {
          isWrite: m !== "GET" && m !== "HEAD",
          allowNullOriginOnGet: suffix.startsWith("/preview") && (m === "GET" || m === "HEAD"),
        });
        if (!gate.ok) { sendError(res, gate.status, gate.error); return; }
      }
      return route.handler({ req, res, url: parseUrl(req) });
    };
    if (reserved.has(suffix)) {
      if (!OVERRIDABLE.has(suffix)) continue;
      const index = entries.findIndex(([existing]) => existing === suffix);
      if (index >= 0) entries[index] = [suffix, handler, kind];
      continue;
    }
    reserved.add(suffix);
    entries.push([suffix, handler, kind]);
  }

  for (const [suffix, handler, kind] of entries) {
    const wrapped = async (req: Req, res: Res): Promise<void> => {
      try {
        if (!suffix.startsWith("/remote/") && suffix !== "/remote") {
          const m = String(req?.method ?? "GET").toUpperCase();
          const gate = checkLocalBridgeAccess(req, { isWrite: m !== "GET" && m !== "HEAD" });
          if (!gate.ok) { sendError(res, gate.status, gate.error); return; }
        }
        await handler(req, res);
      } catch (error) { sendError(res, 400, error); }
    };
    const result = webServer.register({ kind, path: `${API_PREFIX}${suffix}`, auth: "anonymous", handler: wrapped });
    if (typeof result === "function") disposers.push(result as () => void);
  }
  if (typeof deps.extraRoutes === "function" && !reserved.has("/")) {
    const dynamicHandler = async (req: Req, res: Res): Promise<void> => {
      try {
        const url = parseUrl(req);
        const rawTail = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : url.pathname;
        const tail = rawTail.startsWith("/") ? rawTail : `/${rawTail}`;
        const dynamicRoutes = deps.extraRoutes?.() ?? [];
        let matched: { route: RegisteredRoute; suffix: string } | undefined;
        for (const r of dynamicRoutes) {
          const s = r.suffix.startsWith("/") ? r.suffix : `/${r.suffix}`;
          if (r.kind !== "prefix" && s === tail) { matched = { route: r, suffix: s }; break; }
          if (r.kind === "prefix" && (tail === s || tail.startsWith(`${s}/`))) {
            if (!matched || s.length > matched.suffix.length) matched = { route: r, suffix: s };
          }
        }
        if (!matched) { sendJson(res, 404, { ok: false, error: `Unknown workbench route: ${tail}` }); return; }
        if (!matched.suffix.startsWith("/remote/") && matched.suffix !== "/remote") {
          const m = String(req?.method ?? "GET").toUpperCase();
          const gate = checkLocalBridgeAccess(req, {
            isWrite: m !== "GET" && m !== "HEAD",
            allowNullOriginOnGet: matched.suffix.startsWith("/preview") && (m === "GET" || m === "HEAD"),
          });
          if (!gate.ok) { sendError(res, gate.status, gate.error); return; }
        }
        await matched.route.handler({ req, res, url });
      } catch (error) { sendError(res, 400, error); }
    };
    const dynReg = webServer.register({ kind: "prefix", path: `${API_PREFIX}/`, auth: "anonymous", handler: dynamicHandler });
    if (typeof dynReg === "function") disposers.push(dynReg as () => void);
  }
  const injectCtx = deps.ctx ?? webServer.ctx;
  if (typeof injectCtx?.on === "function") {
    const offInject = injectCtx.on("webserver/index-inject", (table: unknown) => {
      if (
        Array.isArray(table) &&
        !table.some((row) => isRecord(row) && row.kind === "global" && row.name === "__DSH_WORKBENCH_V2_API__")
      ) {
        table.push({ kind: "global", name: "__DSH_WORKBENCH_V2_API__", value: API_PREFIX });
      }
    });
    if (typeof offInject === "function") disposers.push(offInject as () => void);
  }
  if (typeof webServer.tapIndex === "function") {
    const untap = webServer.tapIndex(apiScript);
    if (typeof untap === "function") disposers.push(untap as () => void);
  }

  return {
    paths: entries.map(([suffix]) => `${API_PREFIX}${suffix}`),
    dispose: () => {
      events.stop();
      for (const dispose of disposers) dispose();
      disposers.length = 0;
    },
  };
}
