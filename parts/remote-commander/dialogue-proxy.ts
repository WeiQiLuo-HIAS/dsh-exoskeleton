/** Workspace/approval public-state helpers and /remote/dialogue proxy route. */
import { basename, resolve } from "node:path";
import type { HttpRouteContext } from "../../core/contracts.ts";
import { checkRemoteAccess, readJsonBody, sendJson, type ReqLike, type ResLike, type RouterDeps } from "./auth.ts";

export interface PublicWorkspaceEntry {
  workspaceDir: string;
  name: string;
  active: boolean;
  attached: boolean;
}

export interface PendingApprovalSummary {
  approvalId: string;
  toolName: string;
  reason: string;
  sessionId?: string;
  createdAt?: string;
  status: string;
}

const HUB_KEY = Symbol.for("dsh-workbench-v2.mobile-companion.hub");
const LEGACY_APPROVALS_KEY = Symbol.for("dsh-workbench-v2.remote-approvals");
const APPROVAL_REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");

export function collectDiscoverableWorkspaces(currentWorkspaceDir: string): PublicWorkspaceEntry[] {
  const map = new Map<string, PublicWorkspaceEntry>();
  const add = (dir: string, attached: boolean) => {
    const clean = dir.trim();
    if (!clean) return;
    const key = process.platform === "win32" ? clean.toLowerCase() : clean;
    const prev = map.get(key);
    map.set(key, {
      workspaceDir: clean,
      name: basename(clean) || clean,
      active: clean === currentWorkspaceDir || key === (process.platform === "win32" ? currentWorkspaceDir.toLowerCase() : currentWorkspaceDir),
      attached: Boolean(prev?.attached || attached),
    });
  };

  add(currentWorkspaceDir, false);
  const hub = (globalThis as Record<symbol, { workspaces?: Map<string, { workspaceDir?: string; isHostAttached?: () => boolean }> } | undefined>)[HUB_KEY];
  if (hub?.workspaces instanceof Map) {
    for (const entry of hub.workspaces.values()) {
      if (typeof entry?.workspaceDir === "string" && entry.workspaceDir.trim()) {
        let attached = false;
        try { attached = Boolean(entry.isHostAttached?.()); } catch { /* ignore */ }
        add(entry.workspaceDir, attached);
      }
    }
  }
  return [...map.values()];
}

function normalizeWs(dir?: string): string {
  const clean = typeof dir === "string" ? dir.trim() : "";
  if (!clean) return "";
  const norm = resolve(clean).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? norm.toLowerCase() : norm;
}

function normalizeApprovalItems(raw: unknown, workspaceDir: string, out: Map<string, PendingApprovalSummary>): void {
  const targetWs = normalizeWs(workspaceDir);
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw instanceof Map
      ? [...raw.values()]
      : raw && typeof raw === "object" && ((raw as { approvals?: unknown }).approvals instanceof Map || Array.isArray((raw as { approvals?: unknown }).approvals))
        ? ((raw as { approvals: unknown }).approvals instanceof Map
            ? [...((raw as { approvals: Map<string, unknown> }).approvals.values())]
            : ((raw as { approvals: unknown[] }).approvals))
        : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const approvalId = typeof rec.approvalId === "string" ? rec.approvalId.trim() : "";
    if (!approvalId) continue;
    const status = typeof rec.status === "string" ? rec.status.trim() : "pending";
    if (status && status !== "pending") continue;
    if (rec.triageStage === "coordinator") continue;
    const itemWs = typeof rec.workspaceDir === "string" ? rec.workspaceDir.trim() : "";
    if (itemWs && normalizeWs(itemWs) !== targetWs) continue;
    out.set(approvalId, {
      approvalId,
      toolName: typeof rec.toolName === "string" && rec.toolName.trim() ? rec.toolName.trim() : "敏感操作",
      reason: typeof rec.reason === "string" && rec.reason.trim() ? rec.reason.trim() : "需要机主审批确认",
      ...(typeof rec.sessionId === "string" && rec.sessionId ? { sessionId: rec.sessionId } : {}),
      ...(typeof rec.createdAt === "string" && rec.createdAt ? { createdAt: rec.createdAt } : {}),
      status: "pending",
    });
  }
}

export function collectPendingApprovals(workspaceDir: string): PendingApprovalSummary[] {
  const out = new Map<string, PendingApprovalSummary>();
  const g = globalThis as Record<symbol, unknown>;
  normalizeApprovalItems(g[LEGACY_APPROVALS_KEY], workspaceDir, out);
  normalizeApprovalItems(g[APPROVAL_REGISTRY_KEY], workspaceDir, out);
  return [...out.values()];
}

function normalizeTarget(rawTarget: unknown, ticketId?: string): string {
  const raw = typeof rawTarget === "string" ? rawTarget.trim() : "";
  if (!raw) return ticketId ? `@${ticketId}` : "@coordinator";
  const clean = raw.replace(/^@+/, "");
  const low = clean.toLowerCase();
  if (low === "broadcast" || low === "all") return "@all";
  return raw.startsWith("@") ? raw : `@${clean}`;
}

export async function handleRemoteDialogue(ctx: HttpRouteContext, deps: RouterDeps): Promise<void> {
  const req = ctx.req as ReqLike;
  const res = ctx.res as ResLike;
  const method = String(req?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    res.setHeader?.("allow", "GET, POST");
    sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST。" });
    return;
  }
  const gate = checkRemoteAccess(req, deps.store);
  if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.message }); return; }

  const dialogueRoute = (deps.chassis.getRoutes?.() ?? []).find((r) => r.kind !== "prefix" && r.suffix === "/dialogue");

  if (method === "GET") {
    if (dialogueRoute) {
      await dialogueRoute.handler({
        req: { method: "GET", headers: req.headers ?? {}, socket: { remoteAddress: "127.0.0.1" } },
        res,
        url: ctx.url,
      });
      return;
    }
    const targetFilter = ctx.url?.searchParams?.get("target")?.trim().toLowerCase() || "";
    const ticketFilter = ctx.url?.searchParams?.get("ticketId")?.trim().toLowerCase() || "";
    const rawLimit = Number(ctx.url?.searchParams?.get("limit") ?? "50");
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const items = (deps.chassis.timeline?.readAll?.() ?? [])
      .filter((ev) => {
        if (ev.kind !== "sync") return false;
        if (ticketFilter) {
          const evTicket = typeof ev.data?.ticketId === "string" ? ev.data.ticketId.trim().toLowerCase() : "";
          const toLow = String(ev.to ?? "").trim().toLowerCase().replace(/^@+/, "");
          if (evTicket !== ticketFilter && toLow !== ticketFilter) return false;
        }
        if (targetFilter && targetFilter !== "@all" && targetFilter !== "all" && targetFilter !== "broadcast") {
          const tBare = targetFilter.replace(/^@+/, "");
          const toBare = String(ev.to ?? "").trim().toLowerCase().replace(/^@+/, "");
          const actorBare = String(ev.actor ?? "").trim().toLowerCase().replace(/^@+/, "");
          if (toBare !== tBare && actorBare !== tBare && toBare !== "all" && toBare !== "broadcast") return false;
        }
        return true;
      })
      .slice(-limit);
    sendJson(res, 200, { ok: true, items });
    return;
  }

  let body: Record<string, unknown> = {};
  try {
    body = await readJsonBody(req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "请求体不是合法 JSON";
    sendJson(res, msg.includes("上限") ? 413 : 400, { ok: false, error: msg });
    return;
  }

  if (dialogueRoute) {
    await dialogueRoute.handler({
      req: { method: "POST", headers: { "content-type": "application/json" }, body, socket: { remoteAddress: "127.0.0.1" } },
      res,
      url: ctx.url,
    });
    return;
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) { sendJson(res, 400, { ok: false, error: "dialogue 需要非空的 message 内容" }); return; }
  const ticketId = typeof body.ticketId === "string" && body.ticketId.trim() ? body.ticketId.trim() : undefined;
  const urgent = typeof body.urgent === "boolean" ? body.urgent : undefined;
  const actor = typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "human:remote";
  const target = normalizeTarget(body.target, ticketId);
  const data: Record<string, unknown> = {
    ...(ticketId ? { ticketId } : {}),
    ...(urgent !== undefined ? { urgent } : {}),
    fromRole: actor,
  };
  const event = deps.chassis.timeline.append({
    kind: "sync",
    topic: "dialogue.chat",
    actor,
    to: target,
    summary: message,
    data,
  });
  deps.chassis.emit("agent.sync", {
    ...event,
    actor,
    fromRole: actor,
    to: target,
    topic: "dialogue.chat",
    message,
    ...(ticketId ? { ticketId } : {}),
    ...(urgent !== undefined ? { urgent } : {}),
    data,
    ts: event.recordedAt,
  });
  sendJson(res, 200, { ok: true, target, ...(ticketId ? { ticketId } : {}), queued: true, seq: event.seq });
}
