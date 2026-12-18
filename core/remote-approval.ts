/**
 * Shared mobile approval registry & active mobile turn context.
 * Lives in core/ so external-router and remote-commander stay decoupled.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

export type MobileApprovalDecision = "approved" | "rejected";
export type ApprovalTriageStage = "coordinator" | "human";

export interface PendingMobileApproval {
  approvalId: string;
  sessionId: string;
  roleId?: string;
  ticketId?: string;
  workspaceDir?: string;
  toolName: string;
  reason: string;
  callId?: string;
  triageStage: ApprovalTriageStage;
  coordinatorNote?: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | MobileApprovalDecision | "expired";
  resolve: (decision: MobileApprovalDecision, guidance?: string) => void;
  resolveQuestionFn?: (decision: MobileApprovalDecision | "timeout") => void;
  onEscalateToHuman?: (note?: string) => void;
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
  triageStage: ApprovalTriageStage;
  coordinatorNote?: string;
  createdAt: string;
  expiresAt: string;
}

export interface ResolvedApprovalRecord {
  questionId: string;
  choice: string;
  resolvedAt: string;
  resolvedBy: string;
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
  resolvedHistory?: ResolvedApprovalRecord[];
  approvedOnceSessions: Map<string, { remaining: number; atMs: number }>;
  activeTurns: Map<string, ActiveMobileTurn>;
  turnPreferFlash: Map<string, boolean>;
  emitApproval?: (payload: Record<string, unknown>) => void;
  create?: typeof createMobileApprovalRequest;
  resolve?: typeof resolveMobileApproval;
  escalate?: typeof escalateMobileApproval;
  list?: typeof listPendingMobileApprovals;
  recordResolved?: typeof recordResolvedApproval;
  listResolved?: typeof listRecentlyResolvedApprovals;
}

const REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const MIRROR_KEY = Symbol.for("dsh-workbench-v2.remote-approvals");
const DECISION_TTL_MS = 10 * 60 * 1000;
const MAX_RESOLVED_HISTORY = 20;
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
      resolvedHistory: [],
      approvedOnceSessions: new Map(),
      activeTurns: new Map(),
      turnPreferFlash: new Map(),
    };
  }
  const store = g[REGISTRY_KEY]!;
  if (!Array.isArray(store.resolvedHistory)) store.resolvedHistory = [];
  store.create = createMobileApprovalRequest;
  store.resolve = resolveMobileApproval;
  store.escalate = escalateMobileApproval;
  store.list = listPendingMobileApprovals;
  store.recordResolved = recordResolvedApproval;
  store.listResolved = listRecentlyResolvedApprovals;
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

function isNonHumanActor(actor?: string): boolean {
  const clean = typeof actor === "string" ? actor.trim().toLowerCase().replace(/^@+/, "") : "";
  if (!clean) return false;
  return (
    clean === "coordinator" ||
    clean.startsWith("coordinator.") ||
    clean === "worker" ||
    clean.startsWith("worker.") ||
    clean === "qa" ||
    clean.startsWith("qa.") ||
    clean === "ai" ||
    clean === "agent"
  );
}

export function createMobileApprovalRequest(opts: {
  sessionId: string;
  toolName: string;
  reason: string;
  callId?: string;
  roleId?: string;
  ticketId?: string;
  workspaceDir?: string;
  triageStage?: ApprovalTriageStage;
  timeoutMs?: number;
  resolveQuestionFn?: (decision: MobileApprovalDecision | "timeout") => void;
  onEscalateToHuman?: (note?: string) => void;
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
  const triageStage: ApprovalTriageStage = opts.triageStage === "coordinator" ? "coordinator" : "human";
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
    triageStage,
    createdAt,
    expiresAt,
    status: "pending",
    ...(opts.resolveQuestionFn ? { resolveQuestionFn: opts.resolveQuestionFn } : {}),
    ...(opts.onEscalateToHuman ? { onEscalateToHuman: opts.onEscalateToHuman } : {}),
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

  if (triageStage === "human") {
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
        triageStage,
        createdAt,
        expiresAt,
      });
    } catch { /* ignore listener errors */ }
  }

  return { approvalId, promise };
}

export function escalateMobileApproval(
  approvalId: string,
  note?: string,
): { ok: boolean; found: boolean; approvalId: string; triageStage?: ApprovalTriageStage; sessionId?: string; error?: string } {
  const cleanId = approvalId.trim();
  const store = getStore();
  const mirror = getMirror();
  pruneExpired(store);
  const pending = store.approvals.get(cleanId) ?? mirror.get(cleanId);
  if (!pending || pending.status !== "pending") {
    return { ok: false, found: false, approvalId: cleanId, error: `未找到待分诊的审批请求：${cleanId}` };
  }
  const cleanNote = typeof note === "string" && note.trim() ? note.trim() : undefined;
  if (cleanNote) pending.coordinatorNote = cleanNote;
  const alreadyHuman = pending.triageStage === "human";
  pending.triageStage = "human";
  if (!alreadyHuman) {
    const turn = getActiveMobileTurn(pending.sessionId);
    try {
      store.emitApproval?.({
        approvalId: pending.approvalId,
        sessionId: pending.sessionId,
        ...(pending.roleId ? { roleId: pending.roleId } : {}),
        ...(pending.ticketId ? { ticketId: pending.ticketId } : {}),
        ...(pending.workspaceDir ? { workspaceDir: pending.workspaceDir } : {}),
        ...(turn ? { requestId: turn.requestId, mobileSessionId: turn.mobileSessionId } : {}),
        toolName: pending.toolName,
        reason: cleanNote ? `${pending.reason}（主控升级说明：${cleanNote}）` : pending.reason,
        triageStage: "human",
        ...(cleanNote ? { coordinatorNote: cleanNote } : {}),
        createdAt: pending.createdAt,
        expiresAt: pending.expiresAt,
      });
    } catch { /* ignore listener errors */ }
    try { pending.onEscalateToHuman?.(cleanNote); } catch { /* ignore */ }
  }
  return { ok: true, found: true, approvalId: cleanId, triageStage: "human", sessionId: pending.sessionId };
}

export function recordResolvedApproval(entry: {
  questionId: string;
  choice: string;
  resolvedAt?: string;
  resolvedBy?: string;
}): ResolvedApprovalRecord | null {
  const questionId = typeof entry?.questionId === "string" ? entry.questionId.trim() : "";
  const choice = typeof entry?.choice === "string" ? entry.choice.trim() : "";
  if (!questionId || !choice) return null;
  const store = getStore();
  const list = store.resolvedHistory ?? (store.resolvedHistory = []);
  const rec: ResolvedApprovalRecord = {
    questionId,
    choice,
    resolvedAt: typeof entry.resolvedAt === "string" && entry.resolvedAt.trim() ? entry.resolvedAt.trim() : new Date().toISOString(),
    resolvedBy: typeof entry.resolvedBy === "string" && entry.resolvedBy.trim() ? entry.resolvedBy.trim() : "desktop",
  };
  const existingIdx = list.findIndex((item) => item.questionId === questionId);
  if (existingIdx >= 0) list.splice(existingIdx, 1);
  list.unshift(rec);
  if (list.length > MAX_RESOLVED_HISTORY) list.length = MAX_RESOLVED_HISTORY;
  return rec;
}

export function listRecentlyResolvedApprovals(limit = MAX_RESOLVED_HISTORY): ResolvedApprovalRecord[] {
  const store = getStore();
  const list = Array.isArray(store.resolvedHistory) ? store.resolvedHistory : [];
  const cap = Math.max(0, Math.min(MAX_RESOLVED_HISTORY, Math.floor(Number(limit) || MAX_RESOLVED_HISTORY)));
  return list.slice(0, cap).map((item) => ({ ...item }));
}

export function resolveMobileApproval(
  approvalId: string,
  decision: MobileApprovalDecision,
  opts?: { actor?: string; guidance?: string; choice?: string },
): { ok: boolean; found: boolean; approvalId: string; decision: MobileApprovalDecision; sessionId?: string; roleId?: string; ticketId?: string; error?: string } {
  const cleanId = approvalId.trim();
  // Hard safety invariant (True Bottom Line #1): Coordinator / AI agents can NEVER approve on behalf of human.
  if (decision === "approved" && isNonHumanActor(opts?.actor)) {
    return {
      ok: false,
      found: Boolean(getStore().approvals.get(cleanId) ?? getMirror().get(cleanId)),
      approvalId: cleanId,
      decision,
      error: "【防误杀硬红线】主控与 AI 代理无权代人类批准敏感操作，仅允许拒绝拦截或升级请人类本人确认。",
    };
  }
  const store = getStore();
  const mirror = getMirror();
  pruneExpired(store);
  const pending = store.approvals.get(cleanId) ?? mirror.get(cleanId);
  if (pending) {
    const sid = pending.sessionId;
    const roleId = pending.roleId;
    const ticketId = pending.ticketId;
    if (decision === "approved") grantUserApprovedOnce(sid, 1);
    pending.resolve(decision, opts?.guidance);
    store.approvals.delete(cleanId);
    mirror.delete(cleanId);
    recordResolvedApproval({
      questionId: cleanId,
      choice: typeof opts?.choice === "string" && opts.choice.trim() ? opts.choice.trim() : decision,
      resolvedAt: new Date().toISOString(),
      resolvedBy: typeof opts?.actor === "string" && opts.actor.trim() ? opts.actor.trim() : "desktop",
    });
    return {
      ok: true,
      found: true,
      approvalId: cleanId,
      decision,
      sessionId: sid,
      ...(roleId ? { roleId } : {}),
      ...(ticketId ? { ticketId } : {}),
    };
  }
  const active = [...store.activeTurns.values()][0];
  store.recentDecisions.set(cleanId, { decision, sessionId: active?.dshSessionId || "", atMs: Date.now() });
  if (decision === "approved" && active?.dshSessionId) {
    grantUserApprovedOnce(active.dshSessionId, 1);
  }
  return { ok: true, found: false, approvalId: cleanId, decision, ...(active?.dshSessionId ? { sessionId: active.dshSessionId } : {}) };
}

export function listPendingMobileApprovals(
  workspaceDir?: string,
  opts?: { includeCoordinatorTriage?: boolean },
): PendingMobileApprovalView[] {
  const store = getStore();
  const mirror = getMirror();
  const targetWs = normalizeWs(workspaceDir);
  const includeCoord = opts?.includeCoordinatorTriage === true;
  const combined = new Map<string, PendingMobileApproval>();
  for (const [id, item] of store.approvals) combined.set(id, item);
  for (const [id, item] of mirror) {
    if (!combined.has(id)) combined.set(id, item);
  }
  const out: PendingMobileApprovalView[] = [];
  for (const item of combined.values()) {
    if (!item || item.status !== "pending") continue;
    const stage: ApprovalTriageStage = item.triageStage === "coordinator" ? "coordinator" : "human";
    if (!includeCoord && stage === "coordinator") continue;
    if (targetWs) {
      const itemWs = normalizeWs(item.workspaceDir);
      if (itemWs && itemWs !== targetWs) continue;
    }
    out.push({
      approvalId: item.approvalId,
      sessionId: item.sessionId,
      ...(item.roleId ? { roleId: item.roleId } : {}),
      ...(item.ticketId ? { ticketId: item.ticketId } : {}),
      ...(item.workspaceDir ? { workspaceDir: item.workspaceDir } : {}),
      toolName: item.toolName,
      reason: item.reason,
      triageStage: stage,
      ...(item.coordinatorNote ? { coordinatorNote: item.coordinatorNote } : {}),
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
