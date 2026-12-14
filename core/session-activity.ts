import type { LiveActivityEntry, PendingApprovalActivity, SessionLiveActivity, SessionPulseSource, SessionTurnState } from "./contracts.ts";
import { listPendingMobileApprovals } from "./remote-approval.ts";

export interface ToolStartInput {
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  toolName: string;
  summary?: string;
  at?: string;
}

export interface ToolEndInput {
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  toolName: string;
  summary?: string;
  ok?: boolean;
  at?: string;
}

export interface TurnEventInput {
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  turnState: SessionTurnState;
  pendingApproval?: PendingApprovalActivity | null;
  at?: string;
}

export interface SessionBindingLike {
  roleId?: string;
  status?: string;
  activeTicketId?: string;
  boundAt?: string;
}

function cleanStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeIso(at?: string | number): string {
  if (typeof at === "number" && Number.isFinite(at) && at > 0) return new Date(at).toISOString();
  const text = cleanStr(at);
  if (text && !Number.isNaN(Date.parse(text))) return text;
  return new Date().toISOString();
}

function pickLatestIso(...candidates: Array<string | undefined>): string {
  let best = "";
  let bestMs = -Infinity;
  for (const iso of candidates) {
    const clean = cleanStr(iso);
    if (!clean) continue;
    const ms = Date.parse(clean);
    if (!Number.isNaN(ms) && ms >= bestMs) {
      bestMs = ms;
      best = clean;
    }
  }
  return best || new Date().toISOString();
}

function cloneActivity(entry: SessionLiveActivity): SessionLiveActivity {
  return {
    sessionId: entry.sessionId,
    ...(entry.roleId ? { roleId: entry.roleId } : {}),
    ...(entry.ticketId ? { ticketId: entry.ticketId } : {}),
    ...(entry.activeTool ? { activeTool: { ...entry.activeTool } } : {}),
    ...(entry.lastTool ? { lastTool: { ...entry.lastTool } } : {}),
    ...(entry.pendingApproval ? { pendingApproval: { ...entry.pendingApproval } } : {}),
    turnState: entry.turnState,
    updatedAt: entry.updatedAt,
    ...(entry.lastPulseAt ? { lastPulseAt: entry.lastPulseAt } : {}),
    ...(typeof entry.silentMs === "number" ? { silentMs: entry.silentMs } : {}),
    ...(entry.pulseSource ? { pulseSource: entry.pulseSource } : {}),
    ...(typeof entry.streamBytes === "number" ? { streamBytes: entry.streamBytes } : {}),
    ...(typeof entry.jobBytes === "number" ? { jobBytes: entry.jobBytes } : {}),
  };
}

function fallbackToolsFromFeed(feed: LiveActivityEntry[] | undefined): {
  activeTool?: SessionLiveActivity["activeTool"];
  lastTool?: SessionLiveActivity["lastTool"];
} {
  if (!Array.isArray(feed) || feed.length === 0) return {};
  let activeTool: SessionLiveActivity["activeTool"];
  let lastTool: SessionLiveActivity["lastTool"];
  for (const item of feed) {
    if (!item || typeof item !== "object" || !cleanStr(item.tool)) continue;
    const at = cleanStr(item.at) || new Date().toISOString();
    const summary = cleanStr(item.summary);
    if (item.phase === "start") {
      activeTool = { name: item.tool, summary: summary || item.tool, startedAt: at };
    } else if (item.phase === "end") {
      activeTool = undefined;
      lastTool = {
        name: item.tool,
        ...(summary ? { summary } : {}),
        finishedAt: at,
        ok: !summary.startsWith("失败"),
      };
    }
  }
  return { ...(activeTool ? { activeTool } : {}), ...(lastTool ? { lastTool } : {}) };
}

/** Tracks live per-session tool execution and projects `idle_unsubmitted` status. */
export class SessionActivityTracker {
  private readonly entries = new Map<string, SessionLiveActivity>();

  get(sessionId: string): SessionLiveActivity | undefined {
    const sid = cleanStr(sessionId);
    const existing = sid ? this.entries.get(sid) : undefined;
    return existing ? cloneActivity(existing) : undefined;
  }

  hasActiveTool(sessionId: string): boolean {
    const sid = cleanStr(sessionId);
    return Boolean(sid && this.entries.get(sid)?.activeTool);
  }

  onToolStart(input: ToolStartInput): SessionLiveActivity | null {
    const sessionId = cleanStr(input.sessionId);
    const toolName = cleanStr(input.toolName);
    if (!sessionId || !toolName) return null;
    const now = cleanStr(input.at) || new Date().toISOString();
    const prev = this.entries.get(sessionId);
    const roleId = cleanStr(input.roleId) || prev?.roleId;
    const ticketId = cleanStr(input.ticketId) || prev?.ticketId;
    const next: SessionLiveActivity = {
      sessionId,
      ...(roleId ? { roleId } : {}),
      ...(ticketId ? { ticketId } : {}),
      activeTool: { name: toolName, summary: cleanStr(input.summary) || toolName, startedAt: now },
      ...(prev?.lastTool ? { lastTool: { ...prev.lastTool } } : {}),
      turnState: "running",
      updatedAt: now,
      lastPulseAt: pickLatestIso(prev?.lastPulseAt, now),
      pulseSource: "tool",
      ...(typeof prev?.streamBytes === "number" ? { streamBytes: prev.streamBytes } : {}),
      ...(typeof prev?.jobBytes === "number" ? { jobBytes: prev.jobBytes } : {}),
    };
    this.entries.set(sessionId, next);
    return cloneActivity(next);
  }

  onToolEnd(input: ToolEndInput): SessionLiveActivity | null {
    const sessionId = cleanStr(input.sessionId);
    const toolName = cleanStr(input.toolName);
    if (!sessionId || !toolName) return null;
    const now = cleanStr(input.at) || new Date().toISOString();
    const prev = this.entries.get(sessionId);
    const roleId = cleanStr(input.roleId) || prev?.roleId;
    const ticketId = cleanStr(input.ticketId) || prev?.ticketId;
    const summary = cleanStr(input.summary);
    const next: SessionLiveActivity = {
      sessionId,
      ...(roleId ? { roleId } : {}),
      ...(ticketId ? { ticketId } : {}),
      lastTool: {
        name: toolName,
        ...(summary ? { summary } : {}),
        finishedAt: now,
        ok: input.ok !== false,
      },
      turnState: prev?.turnState === "idle" || prev?.turnState === "idle_unsubmitted" ? prev.turnState : "running",
      updatedAt: now,
      lastPulseAt: pickLatestIso(prev?.lastPulseAt, now),
      pulseSource: "tool",
      ...(typeof prev?.streamBytes === "number" ? { streamBytes: prev.streamBytes } : {}),
      ...(typeof prev?.jobBytes === "number" ? { jobBytes: prev.jobBytes } : {}),
    };
    this.entries.set(sessionId, next);
    return cloneActivity(next);
  }

  onTurnEvent(input: TurnEventInput): SessionLiveActivity | null {
    const sessionId = cleanStr(input.sessionId);
    if (!sessionId) return null;
    const now = cleanStr(input.at) || new Date().toISOString();
    const prev = this.entries.get(sessionId);
    const roleId = cleanStr(input.roleId) || prev?.roleId;
    const ticketId = cleanStr(input.ticketId) || prev?.ticketId;
    const keepActive =
      input.turnState === "running" || input.turnState === "awaiting_approval" ? prev?.activeTool : undefined;
    const pendingApproval =
      input.turnState === "awaiting_approval"
        ? (input.pendingApproval ? { ...input.pendingApproval } : prev?.pendingApproval ? { ...prev.pendingApproval } : undefined)
        : undefined;
    const startedNewTurn = input.turnState === "running" && prev?.turnState !== "running";
    const lastPulseAt = startedNewTurn ? pickLatestIso(prev?.lastPulseAt, now) : (prev?.lastPulseAt ?? now);
    const pulseSource: SessionPulseSource =
      input.turnState === "idle" || input.turnState === "idle_unsubmitted"
        ? "idle"
        : (prev?.pulseSource && prev.pulseSource !== "idle" ? prev.pulseSource : "tool");
    const next: SessionLiveActivity = {
      sessionId,
      ...(roleId ? { roleId } : {}),
      ...(ticketId ? { ticketId } : {}),
      ...(keepActive ? { activeTool: { ...keepActive } } : {}),
      ...(prev?.lastTool ? { lastTool: { ...prev.lastTool } } : {}),
      ...(pendingApproval ? { pendingApproval } : {}),
      turnState: input.turnState,
      updatedAt: now,
      lastPulseAt,
      pulseSource,
      ...(typeof prev?.streamBytes === "number" ? { streamBytes: prev.streamBytes } : {}),
      ...(startedNewTurn ? { jobBytes: 0 } : typeof prev?.jobBytes === "number" ? { jobBytes: prev.jobBytes } : {}),
    };
    this.entries.set(sessionId, next);
    return cloneActivity(next);
  }

  recordStream(sessionId: string, deltaBytes: number, at?: string | number): SessionLiveActivity | null {
    const sid = cleanStr(sessionId);
    if (!sid) return null;
    const delta = Number.isFinite(deltaBytes) && deltaBytes > 0 ? Math.floor(deltaBytes) : 0;
    const prev = this.entries.get(sid);
    if (delta <= 0 && prev) return cloneActivity(prev);
    const now = normalizeIso(at);
    const next: SessionLiveActivity = {
      sessionId: sid,
      ...(prev?.roleId ? { roleId: prev.roleId } : {}),
      ...(prev?.ticketId ? { ticketId: prev.ticketId } : {}),
      ...(prev?.activeTool ? { activeTool: { ...prev.activeTool } } : {}),
      ...(prev?.lastTool ? { lastTool: { ...prev.lastTool } } : {}),
      ...(prev?.pendingApproval ? { pendingApproval: { ...prev.pendingApproval } } : {}),
      turnState: prev?.turnState === "awaiting_approval" ? "awaiting_approval" : "running",
      updatedAt: pickLatestIso(prev?.updatedAt, now),
      lastPulseAt: pickLatestIso(prev?.lastPulseAt, now),
      pulseSource: "stream",
      streamBytes: (prev?.streamBytes ?? 0) + delta,
      ...(typeof prev?.jobBytes === "number" ? { jobBytes: prev.jobBytes } : {}),
    };
    this.entries.set(sid, next);
    return cloneActivity(next);
  }

  recordJobOutput(sessionId: string, totalBytes: number, at?: string | number): SessionLiveActivity | null {
    const sid = cleanStr(sessionId);
    if (!sid) return null;
    const total = Number.isFinite(totalBytes) && totalBytes >= 0 ? Math.floor(totalBytes) : 0;
    const prev = this.entries.get(sid);
    const prevBytes = typeof prev?.jobBytes === "number" ? prev.jobBytes : undefined;
    if (prev && prevBytes !== undefined && total > 0 && total <= prevBytes) {
      return cloneActivity(prev);
    }
    const now = normalizeIso(at);
    const next: SessionLiveActivity = {
      sessionId: sid,
      ...(prev?.roleId ? { roleId: prev.roleId } : {}),
      ...(prev?.ticketId ? { ticketId: prev.ticketId } : {}),
      ...(prev?.activeTool ? { activeTool: { ...prev.activeTool } } : {}),
      ...(prev?.lastTool ? { lastTool: { ...prev.lastTool } } : {}),
      ...(prev?.pendingApproval ? { pendingApproval: { ...prev.pendingApproval } } : {}),
      turnState: prev?.turnState === "awaiting_approval" ? "awaiting_approval" : "running",
      updatedAt: pickLatestIso(prev?.updatedAt, now),
      lastPulseAt: pickLatestIso(prev?.lastPulseAt, now),
      pulseSource: "job",
      ...(typeof prev?.streamBytes === "number" ? { streamBytes: prev.streamBytes } : {}),
      jobBytes: Math.max(prevBytes ?? 0, total),
    };
    this.entries.set(sid, next);
    return cloneActivity(next);
  }

  snapshot(
    sessions: Record<string, SessionBindingLike> = {},
    inProgressTickets: ReadonlySet<string> = new Set(),
    openQuestions: ReadonlySet<string> = new Set(),
    getSessionFeed?: (sessionId: string) => LiveActivityEntry[],
    getHostSessionTurnState?: (sessionId: string) => "running" | "idle" | "awaiting_approval" | "unknown",
    nowMs = Date.now(),
  ): Record<string, SessionLiveActivity> {
    const out: Record<string, SessionLiveActivity> = {};
    const pendingBySid = new Map<string, PendingApprovalActivity>();
    for (const item of listPendingMobileApprovals()) {
      if (item.sessionId) {
        pendingBySid.set(item.sessionId, {
          approvalId: item.approvalId,
          toolName: item.toolName,
          reason: item.reason,
          startedAt: item.createdAt,
        });
      }
    }
    const sids = new Set<string>([...this.entries.keys(), ...Object.keys(sessions ?? {})]);
    for (const sid of sids) {
      if (!cleanStr(sid)) continue;
      const existing = this.entries.get(sid);
      const binding = sessions?.[sid];
      const roleId = existing?.roleId ?? cleanStr(binding?.roleId);
      const bindingTicket = cleanStr(binding?.activeTicketId);
      const ticketId =
        bindingTicket || (binding && binding.status === "idle" ? "" : cleanStr(existing?.ticketId));
      const fallback = !existing?.activeTool && !existing?.lastTool && getSessionFeed
        ? fallbackToolsFromFeed(getSessionFeed(sid))
        : {};
      const activeTool = existing?.activeTool ? { ...existing.activeTool } : fallback.activeTool;
      const lastTool = existing?.lastTool ? { ...existing.lastTool } : fallback.lastTool;
      const hostState = getHostSessionTurnState?.(sid) ?? "unknown";
      const pendingFromStore = pendingBySid.get(sid);
      const pendingApproval = pendingFromStore
        ? { ...pendingFromStore }
        : existing?.turnState === "awaiting_approval" && existing.pendingApproval
          ? { ...existing.pendingApproval }
          : undefined;

      let turnState: SessionLiveActivity["turnState"];
      if (pendingFromStore || hostState === "awaiting_approval" || existing?.turnState === "awaiting_approval") {
        turnState = "awaiting_approval";
      } else if (activeTool || hostState === "running") {
        turnState = "running";
      } else {
        const isIdle =
          hostState === "idle" ||
          binding?.status === "idle" ||
          existing?.turnState === "idle" ||
          existing?.turnState === "idle_unsubmitted" ||
          (!binding && !existing?.turnState);
        if (isIdle && ticketId && inProgressTickets.has(ticketId) && !openQuestions.has(ticketId)) {
          turnState = "idle_unsubmitted";
        } else {
          turnState = isIdle ? "idle" : "running";
        }
      }

      const updatedAt =
        pendingApproval?.startedAt ??
        existing?.updatedAt ??
        activeTool?.startedAt ??
        lastTool?.finishedAt ??
        cleanStr(binding?.boundAt) ??
        new Date(nowMs).toISOString();

      const lastPulseAt = pickLatestIso(
        existing?.lastPulseAt,
        activeTool?.startedAt,
        lastTool?.finishedAt,
        updatedAt,
      );
      const pulseSource: SessionPulseSource =
        turnState === "idle" || turnState === "idle_unsubmitted"
          ? "idle"
          : (existing?.pulseSource && existing.pulseSource !== "idle"
              ? existing.pulseSource
              : activeTool
                ? "tool"
                : "idle");
      const lastPulseMs = Date.parse(lastPulseAt);
      const silentMs =
        turnState === "running" && !pendingApproval
          ? Math.max(0, Number.isNaN(lastPulseMs) ? 0 : nowMs - lastPulseMs)
          : undefined;

      out[sid] = {
        sessionId: sid,
        ...(roleId ? { roleId } : {}),
        ...(ticketId ? { ticketId } : {}),
        ...(activeTool ? { activeTool } : {}),
        ...(lastTool ? { lastTool } : {}),
        ...(turnState === "awaiting_approval" && pendingApproval ? { pendingApproval } : {}),
        turnState,
        updatedAt,
        lastPulseAt,
        ...(typeof silentMs === "number" ? { silentMs } : {}),
        pulseSource,
        ...(typeof existing?.streamBytes === "number" ? { streamBytes: existing.streamBytes } : {}),
        ...(typeof existing?.jobBytes === "number" ? { jobBytes: existing.jobBytes } : {}),
      };
    }
    return out;
  }
}
