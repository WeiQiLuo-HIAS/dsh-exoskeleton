import type { BridgeDeps } from "./bridge.ts";
import {
  ALL_SSE_EVENTS,
  allowMethod as allow,
  isRecord,
  parseBridgeUrl as parseUrl,
  safeJson as json,
} from "./access.ts";

type Listener = (event: string, payload: unknown, workspaceKey?: string) => void;
type Req = any;
type Res = any;
type EventDeps = Pick<BridgeDeps, "onEvent" | "signal" | "resolveWorkspaceKey" | "onClientsChanged" | "sseHeartbeatMs">;

/** One shared subscription per mounted bridge. Only the heartbeat follows the client count. */
export function createEventStream(deps: EventDeps) {
  const clients = new Map<Res, { wsKey: string; isCoordinator: boolean }>();
  const lastStateByWs = new Map<string, unknown>();
  // A host may register a listener without returning a disposer.
  let subscribed = false;
  let unsubscribe: (() => void) | void;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const heartbeatMs =
    typeof deps.sseHeartbeatMs === "number" && Number.isFinite(deps.sseHeartbeatMs) && deps.sseHeartbeatMs > 0
      ? Math.max(20, Math.floor(deps.sseHeartbeatMs))
      : 22_000;

  const isClientDead = (client: Res): boolean => Boolean(
    !client
    || client.destroyed === true
    || client.writableEnded === true
    || client.writableDestroyed === true
    || client.socket?.destroyed === true
    || client.socket?.writableEnded === true,
  );

  const stopHeartbeat = (): void => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const isCoordinatorWatching = (wsKey: string): boolean => {
    for (const c of clients.values()) {
      if (c.isCoordinator && (!wsKey || !c.wsKey || c.wsKey === wsKey)) return true;
    }
    return false;
  };

  const computeOnline = (raw: unknown, wsKey: string): { coordinatorWatching: boolean; coordinatorOnline: boolean } => {
    const rec = isRecord(raw) ? raw : {};
    const watching = isCoordinatorWatching(wsKey);
    const hasCoordId = typeof rec.coordinatorSessionId === "string" && rec.coordinatorSessionId.trim().length > 0;
    let hasNative = hasCoordId && !String(rec.coordinatorSessionId).trim().startsWith("external:");
    if (!hasCoordId && isRecord(rec.sessions)) {
      hasNative = Object.entries(rec.sessions).some(([sid, b]) =>
        isRecord(b) && b.roleId === "coordinator" && !sid.startsWith("external:"));
    }
    return { coordinatorWatching: watching, coordinatorOnline: watching || hasNative };
  };

  const notifyCount = () => {
    let uiCount = 0;
    for (const c of clients.values()) if (!c.isCoordinator) uiCount += 1;
    try { deps.onClientsChanged?.(uiCount); } catch { /* ignore */ }
  };

  const dropClient = (client: Res): void => {
    const prev = clients.get(client);
    if (!clients.delete(client)) return;
    if (clients.size === 0) stopHeartbeat();
    notifyCount();
    if (prev?.isCoordinator) broadcastPresence(prev.wsKey, lastStateByWs.get(prev.wsKey));
  };

  const safeWrite = (client: Res, frame: string): boolean => {
    if (isClientDead(client)) {
      dropClient(client);
      return false;
    }
    try {
      client.write?.(frame);
      if (isClientDead(client)) {
        dropClient(client);
        return false;
      }
      return true;
    } catch {
      try { client.end?.(); } catch { /* ignore */ }
      try { client.destroy?.(); } catch { /* ignore */ }
      dropClient(client);
      return false;
    }
  };

  const ensureHeartbeat = (): void => {
    if (heartbeatTimer !== null || stopped || clients.size === 0) return;
    heartbeatTimer = setInterval(() => {
      if (stopped || clients.size === 0) {
        stopHeartbeat();
        return;
      }
      for (const client of [...clients.keys()]) {
        safeWrite(client, ": ping\n\n");
      }
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  };

  const broadcastPresence = (wsKey: string, stateRaw?: unknown): void => {
    if (clients.size === 0) return;
    const { coordinatorWatching, coordinatorOnline } = computeOnline(stateRaw, wsKey);
    const frame = `event: coordinator.presence\ndata: ${json({ event: "coordinator.presence", coordinatorWatching, coordinatorOnline })}\n\n`;
    for (const [client, meta] of [...clients.entries()]) {
      if (meta.isCoordinator) continue;
      if (wsKey && meta.wsKey && wsKey !== meta.wsKey) continue;
      safeWrite(client, frame);
    }
  };

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    stopHeartbeat();
    deps.signal?.removeEventListener("abort", stop);
    if (typeof unsubscribe === "function") unsubscribe();
    unsubscribe = undefined;
    for (const client of [...clients.keys()]) {
      try { client.end?.(); } catch { /* ignore */ }
    }
    clients.clear();
    notifyCount();
  };
  if (deps.signal?.aborted) stop();
  else deps.signal?.addEventListener("abort", stop, { once: true });

  const subscribe = (listener: Listener): (() => void) | void => {
    if (deps.onEvent.length >= 2) {
      const offs = ALL_SSE_EVENTS.map((name) => deps.onEvent(name, (payload: unknown) => listener(name, payload)));
      return () => { for (const off of offs) if (typeof off === "function") (off as () => void)(); };
    }
    return deps.onEvent(listener);
  };

  const ensureEvents = (): void => {
    if (subscribed || stopped) return;
    unsubscribe = subscribe((event, payload, eventWsKey) => {
      if (clients.size === 0) return;
      const name = event.replace(/[^a-zA-Z0-9_.-]/g, "") || "message";
      const data = isRecord(payload) && typeof payload.event !== "string" ? { event: name, ...payload } : payload;
      const frame = `event: ${name}\ndata: ${json(data)}\n\n`;
      for (const [client, meta] of [...clients.entries()]) {
        if (eventWsKey && meta.wsKey && eventWsKey !== meta.wsKey) continue;
        safeWrite(client, frame);
      }
    });
    subscribed = true;
  };

  const eventsHandler = (req: Req, res: Res): void => {
    if (!allow(req, res, "GET")) return;
    res.statusCode = 200;
    res.setHeader?.("content-type", "text/event-stream; charset=utf-8");
    res.setHeader?.("cache-control", "no-cache, no-transform");
    res.setHeader?.("connection", "keep-alive");
    if (stopped || isClientDead(res)) {
      try { res.end?.(); } catch { /* ignore */ }
      return;
    }
    const url = parseUrl(req);
    const wsKey = deps.resolveWorkspaceKey ? deps.resolveWorkspaceKey(url) : "";
    const isCoordinator = url.searchParams.get("role") === "coordinator";
    clients.set(res, { wsKey, isCoordinator });
    notifyCount();
    if (!safeWrite(res, "retry: 1000\n\n")) return;
    ensureEvents();
    ensureHeartbeat();
    if (isCoordinator) broadcastPresence(wsKey, lastStateByWs.get(wsKey));
    const drop = (): void => { dropClient(res); };
    req.on?.("close", drop);
    res.on?.("close", drop);
    res.on?.("finish", drop);
    res.on?.("error", drop);
  };

  const recordState = (wsKey: string, raw: unknown): unknown => {
    lastStateByWs.set(wsKey, raw);
    return isRecord(raw) ? { ...raw, ...computeOnline(raw, wsKey) } : raw;
  };

  return { eventsHandler, recordState, stop };
}
