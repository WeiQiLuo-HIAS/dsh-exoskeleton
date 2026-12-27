/**
 * Part 15 · host-reloader.
 *
 * Owns the last 1% of edits: the static shell. Instead of a full-screen countdown or a forced
 * popup, it arms a silent self-restart, waits for the whole host to be idle and the user's hands
 * to leave the keyboard, then hands the actual kill/relaunch to an external no-steal script.
 * Everything here is observable and refuses loudly instead of guessing.
 */
import type { HttpRouteContext, PartDefinition, ToolParamSpec } from "../../core/contracts.ts";
import { HostReloader, isDryRunKey, reloadRequestError } from "./reloader.ts";
import type { ReloadRequest } from "./types.ts";

interface ReqLike {
  method?: string;
  headers?: Record<string, unknown>;
  body?: unknown;
  socket?: { remoteAddress?: string };
  connection?: { remoteAddress?: string };
  on?: (event: string, fn: () => void) => void;
}

interface ResLike {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  end?: (body?: string) => void;
}

export interface ReloadGate {
  ok: boolean;
  reason?: string;
}

const headerValue = (req: ReqLike, name: string): string => {
  const headers = req?.headers ?? {};
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    const raw = headers[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" ? value.trim() : "";
  }
  return "";
};

const hasHeader = (req: ReqLike, name: string): boolean => {
  const headers = req?.headers ?? {};
  const wanted = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted && String(headers[key] ?? "").trim() !== "");
};

/** `::1`, `127.0.0.1`, and their IPv4-mapped form are the only peers allowed to write. */
export function isLoopbackPeer(req: ReqLike): boolean {
  const raw = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
  const addr = raw.replace(/^::ffff:/i, "").toLowerCase();
  return addr === "127.0.0.1" || addr === "::1";
}

/**
 * Write routes are loopback-only, refuse any proxy hop, and require a header a cross-site form
 * cannot send. An Origin, when present, must be same-host as the request.
 */
export function checkReloadAccess(req: ReqLike): ReloadGate {
  if (!isLoopbackPeer(req)) return { ok: false, reason: "remote-not-loopback" };
  for (const proxy of ["x-forwarded-for", "x-real-ip", "forwarded"]) {
    if (hasHeader(req, proxy)) return { ok: false, reason: `proxy-header:${proxy}` };
  }
  if (headerValue(req, "x-workbench-reload") !== "1") return { ok: false, reason: "missing-x-workbench-reload" };
  const origin = headerValue(req, "origin");
  if (origin) {
    if (origin === "null") return { ok: false, reason: "null-origin" };
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return { ok: false, reason: "bad-origin" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, reason: "bad-origin" };
    const host = headerValue(req, "host");
    if (!host || parsed.host.toLowerCase() !== host.toLowerCase()) return { ok: false, reason: "cross-origin" };
  }
  return { ok: true };
}

const sendJson = (res: ResLike, status: number, body: unknown): void => {
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body ?? null));
};

async function readBody(req: ReqLike): Promise<Record<string, unknown>> {
  let text = "";
  if (req.body !== undefined) {
    text = typeof req.body === "string" || Buffer.isBuffer(req.body) ? String(req.body) : JSON.stringify(req.body);
  } else if (typeof (req as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function") {
    for await (const chunk of req as AsyncIterable<unknown>) {
      text += typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8");
    }
  }
  if (!text.trim()) return {};
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected JSON object");
  return parsed as Record<string, unknown>;
}

const methodOf = (req: ReqLike): string => String(req?.method ?? "GET").toUpperCase();

/** A kernel swap can leave an older, process-wide controller in charge of a live countdown. */
function dispatchReload(reloader: HostReloader, input: Record<string, unknown>) {
  const request = input as ReloadRequest;
  if (reloader.dryRunVersion !== 1) {
    const error = reloadRequestError(request);
    if (error) return error;
    if (request.dryRun === true) {
      return {
        ok: false, mode: request.mode ?? "auto", dryRun: true, executed: false, error: "dry-run-unsupported",
        detail: "当前宿主控制器未声明安全预演能力，未向它发送操作。可通过 /reload/state 查看现有计划。",
      };
    }
  }
  return reloader.handle(request);
}

/** Build the four route handlers around one live controller (exported for tests). */
export function createReloadRoutes(reloader: HostReloader) {
  const stateRoute = (ctx: HttpRouteContext): void => {
    const req = ctx.req as ReqLike;
    const res = ctx.res as ResLike;
    if (methodOf(req) !== "GET") {
      res.setHeader?.("allow", "GET");
      sendJson(res, 405, { ok: false, error: "method-not-allowed" });
      return;
    }
    sendJson(res, 200, reloader.status());
  };

  const writeRoute = (fn: (body: Record<string, unknown>) => unknown) => async (ctx: HttpRouteContext): Promise<void> => {
    const req = ctx.req as ReqLike;
    const res = ctx.res as ResLike;
    if (methodOf(req) !== "POST") {
      res.setHeader?.("allow", "POST");
      sendJson(res, 405, { ok: false, error: "method-not-allowed" });
      return;
    }
    const gate = checkReloadAccess(req);
    if (!gate.ok) {
      sendJson(res, 403, { ok: false, error: "forbidden", reason: gate.reason });
      return;
    }
    if ([...ctx.url.searchParams.keys()].some(isDryRunKey)) {
      sendJson(res, 400, { ok: false, executed: false, error: "invalid-dry-run", detail: "dryRun 必须在 JSON 正文中传入布尔值。" });
      return;
    }
    let body: Record<string, unknown> = {};
    try {
      body = await readBody(req);
    } catch {
      sendJson(res, 400, { ok: false, executed: false, error: "invalid-json-body", detail: "请传入 JSON 对象，预演时使用 dryRun 布尔值 true。" });
      return;
    }
    sendJson(res, 200, await fn(body));
  };

  return {
    "/reload/state": stateRoute,
    "/reload": writeRoute((body) => dispatchReload(reloader, body)),
    "/reload/cancel": writeRoute((body) => dispatchReload(reloader, { ...body, mode: "cancel" })),
    "/reload/activity": writeRoute((body) => {
      if (Object.keys(body).some(isDryRunKey)) {
        return { ok: false, executed: false, error: "dry-run-unsupported", detail: "活动上报不支持预演，未改变倒计时。" };
      }
      const at = Number(body.at);
      return reloader.markActivity(Number.isFinite(at) ? at : undefined);
    }),
  };
}

const PARAMETERS: Record<string, ToolParamSpec> = {
  mode: {
    type: "string",
    description: "auto（按外壳标记选择热切或重启）| hot | restart | status | cancel",
    required: true,
  },
  quietWindowSec: { type: "number", description: "用户键鼠静默窗口秒数（默认 8）" },
  countdownSec: { type: "number", description: "判定全空闲后的倒计时秒数（默认 5）" },
  enableParts: { type: "array", description: "重启恢复时要自动重新启用的零件 ID 列表", items: { type: "string" } },
  dryRun: { type: "boolean", description: "true 仅预演，不热切、不广播、不改变重启计划。重启预演校验后只写预览文件。" },
};

export interface ReloadHub {
  controller: HostReloader | null;
}

export const hostReloaderPart: PartDefinition = {
  id: "host-reloader",
  name: "双空闲静默自重启",
  summary:
    "双空闲静默更新与安全重启：先校验重启方案并等待电脑和用户都空闲后再平滑交接续连，支持只做预演检查而不真正重启。",
  requires: [],
  provides: ["tool:wb_reload", "route:/reload/state", "route:/reload", "route:/reload/cancel", "route:/reload/activity"],
  standalone: true,
  mount(chassis, env) {
    /*
     * Restart is process-wide, so its state must be too. The loader owns one hub object shared by
     * every workspace kernel; a second mount reuses that controller and only re-points its emitter.
     * Otherwise workspace B would show `idle` and be unable to cancel a countdown armed in A.
     */
    const hub = env.config.reloadHub as ReloadHub | undefined;
    const existing = hub?.controller;
    let reloader: HostReloader;
    if (existing && typeof existing.rebindChassis === "function") {
      existing.rebindChassis(chassis);
      reloader = existing;
    } else {
      reloader = new HostReloader({
        workspaceDir: env.workspaceDir,
        homeDir: env.homeDir,
        config: env.config,
        chassis,
      });
      if (hub && typeof hub === "object") hub.controller = reloader;
    }
    chassis.contributeState?.("reloadStatus", () => reloader.status());
    chassis.registerTool({
      name: "wb_reload",
      description:
        "更新影响同一宿主的所有工作区。status 查看计划，cancel 取消，dryRun=true 仅预演。独立中枢热切不更新常驻模块，忙碌计数无法证明可安全重启。",
      roles: ["coordinator"],
      parameters: PARAMETERS,
      async execute(args) {
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          return { ok: false, executed: false, error: "invalid-reload-request", detail: "请使用对象传入参数，预演时设置 dryRun 为 true。" };
        }
        return dispatchReload(reloader, {
          ...args,
          quietWindowSec: typeof args.quietWindowSec === "number" ? args.quietWindowSec : undefined,
          countdownSec: typeof args.countdownSec === "number" ? args.countdownSec : undefined,
          enableParts: Array.isArray(args.enableParts) ? args.enableParts.filter((p): p is string => typeof p === "string") : undefined,
        });
      },
    });
    const routes = createReloadRoutes(reloader);
    chassis.registerRoute?.("/reload/state", routes["/reload/state"], { kind: "exact" });
    chassis.registerRoute?.("/reload", routes["/reload"], { kind: "exact" });
    chassis.registerRoute?.("/reload/cancel", routes["/reload/cancel"], { kind: "exact" });
    chassis.registerRoute?.("/reload/activity", routes["/reload/activity"], { kind: "exact" });
  },
};
