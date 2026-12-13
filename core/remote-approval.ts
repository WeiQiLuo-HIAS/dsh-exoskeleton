/**
 * Shared mobile approval registry & active mobile turn context.
 * Lives in core/ so external-router and remote-commander stay decoupled.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

export type MobileApprovalDecision = "approved" | "rejected";

export interface PendingMobileApproval {
  approvalId: string;
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  workspaceDir?: string;
  toolName: string;
  reason: string;
  callId?: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | MobileApprovalDecision | "expired";
  resolve: (decision: MobileApprovalDecision) => void;
  resolveQuestionFn?: (decision: MobileApprovalDecision | "timeout") => void;
  timer?: ReturnType<typeof setTimeout>;
}

export interface PendingMobileApprovalView {
  approvalId: string;
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  workspaceDir?: string;
  toolName: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
}

export interface ActiveMobileTurn {
  requestId: string;
  mobileSessionId: string;
  dshSessionId: string;
  preferFallbackFlash?: boolean;
  skipMobileTools?: boolean;
  resumeAfterHandoff?: boolean;
  startedAt: string;
}

interface RemoteBridgeStore {
  approvals: Map<string, PendingMobileApproval>;
  recentDecisions: Map<string, { decision: MobileApprovalDecision; sessionId: string; atMs: number }>;
  approvedOnceSessions: Map<string, { remaining: number; atMs: number }>;
  activeTurns: Map<string, ActiveMobileTurn>;
  turnPreferFlash: Map<string, boolean>;
  emitApproval?: (payload: Record<string, unknown>) => void;
  create?: typeof createMobileApprovalRequest;
  resolve?: typeof resolveMobileApproval;
  list?: typeof listPendingMobileApprovals;
}

const REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const MIRROR_KEY = Symbol.for("dsh-workbench-v2.remote-approvals");
const DECISION_TTL_MS = 10 * 60 * 1000;
const DEFAULT_BACKGROUND_APPROVAL_TIMEOUT_MS = 5 * 60_000;

function normalizeWs(dir?: string): string {
  const clean = typeof dir === "string" ? dir.trim() : "";
  if (!clean) return "";
  const norm = resolve(clean).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? norm.toLowerCase() : norm;
}

function getMirror(): Map<string, PendingMobileApproval> {
  const g = globalThis as Record<symbol, Map<string, PendingMobileApproval> | undefined>;
  if (!(g[MIRROR_KEY] instanceof Map)) {
    g[MIRROR_KEY] = new Map();
  }
  return g[MIRROR_KEY]!;
}

function getStore(): RemoteBridgeStore {
  const g = globalThis as Record<symbol, RemoteBridgeStore | undefined>;
  if (!g[REGISTRY_KEY]) {
    g[REGISTRY_KEY] = {
      approvals: new Map(),
      recentDecisions: new Map(),
      approvedOnceSessions: new Map(),
      activeTurns: new Map(),
      turnPreferFlash: new Map(),
    };
  }
  const store = g[REGISTRY_KEY]!;
  store.create = createMobileApprovalRequest;
  store.resolve = resolveMobileApproval;
  store.list = listPendingMobileApprovals;
  getMirror();
  return store;
}

function pruneExpired(store: RemoteBridgeStore, now = Date.now()): void {
  for (const [id, rec] of store.recentDecisions) {
    if (now - rec.atMs > DECISION_TTL_MS) store.recentDecisions.delete(id);
  }
  for (const [sid, rec] of store.approvedOnceSessions) {
    if (now - rec.atMs > DECISION_TTL_MS || rec.remaining <= 0) store.approvedOnceSessions.delete(sid);
  }
}

export function setMobileApprovalEmitter(fn: ((payload: Record<string, unknown>) => void) | undefined): void {
  getStore().emitApproval = fn;
}

export function registerActiveMobileTurn(turn: ActiveMobileTurn): () => void {
  const store = getStore();
  store.activeTurns.set(turn.dshSessionId, turn);
  if (turn.preferFallbackFlash) store.turnPreferFlash.set(turn.dshSessionId, true);
  return () => {
    if (store.activeTurns.get(turn.dshSessionId)?.requestId === turn.requestId) {
      store.activeTurns.delete(turn.dshSessionId);
      store.turnPreferFlash.delete(turn.dshSessionId);
    }
  };
}

export function getActiveMobileTurn(sessionId?: string): ActiveMobileTurn | undefined {
  const store = getStore();
  if (sessionId && store.activeTurns.has(sessionId)) {
    return store.activeTurns.get(sessionId);
  }
  let latest: ActiveMobileTurn | undefined;
  for (const t of store.activeTurns.values()) latest = t;
  return latest;
}

export function shouldPreferFallbackFlashForTurn(sessionId?: string): boolean {
  const store = getStore();
  if (sessionId && store.turnPreferFlash.get(sessionId)) return true;
  for (const v of store.turnPreferFlash.values()) {
    if (v) return true;
  }
  return false;
}

export function grantUserApprovedOnce(sessionId: string, count = 1): void {
  const clean = sessionId.trim();
  if (!clean) return;
  const store = getStore();
  pruneExpired(store);
  const cur = store.approvedOnceSessions.get(clean)?.remaining ?? 0;
  store.approvedOnceSessions.set(clean, { remaining: cur + Math.max(1, count), atMs: Date.now() });
}

export function consumeUserApprovedOnce(sessionId?: string): boolean {
  const store = getStore();
  pruneExpired(store);
  const clean = typeof sessionId === "string" ? sessionId.trim() : "";
  const tryKey = (key: string): boolean => {
    const rec = store.approvedOnceSessions.get(key);
    if (!rec || rec.remaining <= 0) return false;
    rec.remaining -= 1;
    if (rec.remaining <= 0) store.approvedOnceSessions.delete(key);
    return true;
  };
  if (clean && tryKey(clean)) return true;
  if (clean) {
    for (const [k, t] of store.activeTurns) {
      if (t.requestId === clean || t.mobileSessionId === clean || clean.endsWith(`:${k}`)) {
        if (tryKey(k)) return true;
      }
    }
  }
  return false;
}

export function createMobileApprovalRequest(opts: {
  sessionId: string;
  toolName: string;
  reason: string;
  callId?: string;
  roleId?: string;
  ticketId?: string;
  workspaceDir?: string;
  timeoutMs?: number;
  resolveQuestionFn?: (decision: MobileApprovalDecision | "timeout") => void;
}): { approvalId: string; promise: Promise<MobileApprovalDecision | "timeout"> } {
  const store = getStore();
  const mirror = getMirror();
  pruneExpired(store);
  const approvalId = `apr-${randomUUID().slice(0, 10)}`;
  const timeoutMs = Math.max(500, opts.timeoutMs ?? DEFAULT_BACKGROUND_APPROVAL_TIMEOUT_MS);
  const createdMs = Date.now();
  const createdAt = new Date(createdMs).toISOString();
  const expiresAt = new Date(createdMs + timeoutMs).toISOString();
  const roleId = typeof opts.roleId === "string" && opts.roleId.trim() ? opts.roleId.trim() : undefined;
  const ticketId = typeof opts.ticketId === "string" && opts.ticketId.trim() ? opts.ticketId.trim() : undefined;
  const workspaceDir = typeof opts.workspaceDir === "string" && opts.workspaceDir.trim() ? opts.workspaceDir.trim() : undefined;
  const turn = getActiveMobileTurn(opts.sessionId);
  let resolveOuter!: (v: MobileApprovalDecision | "timeout") => void;
  const promise = new Promise<MobileApprovalDecision | "timeout">((resolve) => {
    resolveOuter = resolve;
  });
  const entry: PendingMobileApproval = {
    approvalId,
    sessionId: opts.sessionId,
    ...(roleId ? { roleId } : {}),
    ...(ticketId ? { ticketId } : {}),
    ...(workspaceDir ? { workspaceDir } : {}),
    toolName: opts.toolName,
    reason: opts.reason,
    ...(opts.callId ? { callId: opts.callId } : {}),
    createdAt,
    expiresAt,
    status: "pending",
    ...(opts.resolveQuestionFn ? { resolveQuestionFn: opts.resolveQuestionFn } : {}),
    resolve: (decision) => {
      if (entry.status !== "pending") return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.status = decision;
      store.approvals.delete(approvalId);
      mirror.delete(approvalId);
      store.recentDecisions.set(approvalId, { decision, sessionId: opts.sessionId, atMs: Date.now() });
      try { entry.resolveQuestionFn?.(decision); } catch { /* ignore */ }
      resolveOuter(decision);
    },
  };
  entry.timer = setTimeout(() => {
    if (entry.status !== "pending") return;
    entry.status = "expired";
    store.approvals.delete(approvalId);
    mirror.delete(approvalId);
    try { entry.resolveQuestionFn?.("timeout"); } catch { /* ignore */ }
    resolveOuter("timeout");
  }, timeoutMs);
  entry.timer.unref?.();
  store.approvals.set(approvalId, entry);
  mirror.set(approvalId, entry);

  try {
    store.emitApproval?.({
      approvalId,
      sessionId: opts.sessionId,
      ...(roleId ? { roleId } : {}),
      ...(ticketId ? { ticketId } : {}),
      ...(workspaceDir ? { workspaceDir } : {}),
      ...(turn ? { requestId: turn.requestId, mobileSessionId: turn.mobileSessionId } : {}),
      toolName: opts.toolName,
      reason: opts.reason,
      createdAt,
      expiresAt,
    });
  } catch { /* ignore listener errors */ }

  return { approvalId, promise };
}

export function resolveMobileApproval(
  approvalId: string,
  decision: MobileApprovalDecision,
): { ok: boolean; found: boolean; approvalId: string; decision: MobileApprovalDecision; sessionId?: string } {
  const cleanId = approvalId.trim();
  const store = getStore();
  const mirror = getMirror();
  pruneExpired(store);
  const pending = store.approvals.get(cleanId) ?? mirror.get(cleanId);
  if (pending) {
    const sid = pending.sessionId;
    if (decision === "approved") grantUserApprovedOnce(sid, 1);
    pending.resolve(decision);
    store.approvals.delete(cleanId);
    mirror.delete(cleanId);
    return { ok: true, found: true, approvalId: cleanId, decision, sessionId: sid };
  }
  const active = [...store.activeTurns.values()][0];
  store.recentDecisions.set(cleanId, { decision, sessionId: active?.dshSessionId || "", atMs: Date.now() });
  if (decision === "approved" && active?.dshSessionId) {
    grantUserApprovedOnce(active.dshSessionId, 1);
  }
  return { ok: true, found: false, approvalId: cleanId, decision, ...(active?.dshSessionId ? { sessionId: active.dshSessionId } : {}) };
}

export function listPendingMobileApprovals(workspaceDir?: string): PendingMobileApprovalView[] {
  const store = getStore();
  const mirror = getMirror();
  const targetWs = normalizeWs(workspaceDir);
  const combined = new Map<string, PendingMobileApproval>();
  for (const [id, item] of store.approvals) combined.set(id, item);
  for (const [id, item] of mirror) {
    if (!combined.has(id)) combined.set(id, item);
  }
  const out: PendingMobileApprovalView[] = [];
  for (const item of combined.values()) {
    if (!item || item.status !== "pending") continue;
    if (targetWs) {
      const itemWs = normalizeWs(item.workspaceDir);
      if (!itemWs || itemWs !== targetWs) continue;
    }
    out.push({
      approvalId: item.approvalId,
      sessionId: item.sessionId,
      ...(item.roleId ? { roleId: item.roleId } : {}),
      ...(item.ticketId ? { ticketId: item.ticketId } : {}),
      ...(item.workspaceDir ? { workspaceDir: item.workspaceDir } : {}),
      toolName: item.toolName,
      reason: item.reason,
      createdAt: item.createdAt,
      expiresAt: item.expiresAt ?? "",
    });
  }
  return out;
}

export function getLatestApprovalForSession(sessionId?: string): { approvalId: string; toolName: string; reason: string } | undefined {
  const store = getStore();
  const mirror = getMirror();
  for (const item of [...store.approvals.values(), ...mirror.values()]) {
    if (item.status === "pending" && (!sessionId || item.sessionId === sessionId)) {
      return { approvalId: item.approvalId, toolName: item.toolName, reason: item.reason };
    }
  }
  return undefined;
}
