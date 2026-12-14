/** Zero-idle-polling worker liveness watch: single setTimeout, never kills, calmly notifies coordinator. */
import type { SessionLiveActivity, WorkbenchChassis } from "../../core/contracts.ts";
import { resolveDriverTarget } from "./spawn.ts";
import type { SessionOrchestrator } from "./engine.ts";

export const DEFAULT_SILENT_STALL_MS = 180_000;

export interface SilentStallAlert {
  sessionId: string;
  roleId: string;
  ticketId: string;
  silentMs: number;
  silentSec: number;
  lastPulseAt?: string;
  pulseSource?: string;
  summary: string;
}

export interface LivenessWatchOptions {
  chassis: WorkbenchChassis;
  engine: Pick<SessionOrchestrator, "listActiveWorkers" | "snapshot">;
  coordinatorRoleId?: string;
  silentStallMs?: number;
  now?: () => number;
  notifyCoordinator?: (alert: SilentStallAlert) => Promise<boolean> | boolean;
}

export interface LivenessWatchHandle {
  schedule: () => void;
  dispose: () => void;
  hasTimer: () => boolean;
}

function readOpenQuestionTickets(chassis: WorkbenchChassis): Set<string> {
  const out = new Set<string>();
  try {
    const raw = chassis.getStateContributions?.()?.questions?.();
    if (!Array.isArray(raw)) return out;
    for (const item of raw) {
      const tid = item && typeof item === "object" ? (item as { ticketId?: unknown }).ticketId : undefined;
      if (typeof tid === "string" && tid.trim()) out.add(tid.trim());
    }
  } catch { /* isolate optional questions contribution */ }
  return out;
}

function computeSilentMs(act: SessionLiveActivity, nowMs: number): number {
  if (typeof act.silentMs === "number" && Number.isFinite(act.silentMs) && act.silentMs >= 0) return act.silentMs;
  const refIso = act.lastPulseAt || act.updatedAt;
  const parsed = refIso ? Date.parse(refIso) : NaN;
  return Number.isNaN(parsed) ? 0 : Math.max(0, nowMs - parsed);
}

async function defaultNotifyCoordinator(
  chassis: WorkbenchChassis,
  engine: Pick<SessionOrchestrator, "snapshot">,
  coordinatorRoleId: string,
  alert: SilentStallAlert,
): Promise<boolean> {
  const hostSessionId = engine.snapshot().hostSessionId;
  if (!hostSessionId) return false;
  try {
    chassis.emit("coordinator.wake", {
      event: "coordinator.wake", kind: "worker.silent_stall", urgency: "attention",
      sessionId: hostSessionId, workerSessionId: alert.sessionId, roleId: alert.roleId,
      ticketId: alert.ticketId, silentMs: alert.silentMs, silentSec: alert.silentSec,
      summary: alert.summary, at: new Date().toISOString(),
    });
  } catch { /* isolated */ }
  if (hostSessionId.startsWith("external:")) return true;
  const target = resolveDriverTarget(coordinatorRoleId, {
    getRoles: () => chassis.getRoles(),
    getRuntimes: () => chassis.getRuntimes?.() ?? [],
  });
  if ("failure" in target) return false;
  try {
    const res = await target.driver.send(hostSessionId, alert.summary, "queue");
    return res?.accepted !== false;
  } catch { return false; }
}

export function createLivenessWatch(opts: LivenessWatchOptions): LivenessWatchHandle {
  const threshold = typeof opts.silentStallMs === "number" && Number.isFinite(opts.silentStallMs) && opts.silentStallMs > 0
    ? opts.silentStallMs : DEFAULT_SILENT_STALL_MS;
  const nowFn = opts.now ?? (() => Date.now());
  const coordRole = opts.coordinatorRoleId?.trim() || "coordinator";
  const notified = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const clearTimer = (): void => { if (timer !== null) { clearTimeout(timer); timer = null; } };

  const schedule = (): void => {
    clearTimer();
    if (disposed) return;
    const workers = opts.engine.listActiveWorkers();
    if (workers.length === 0) { notified.clear(); return; }
    const activeIds = new Set(workers.map((w) => w.sessionId));
    for (const sid of notified) if (!activeIds.has(sid)) notified.delete(sid);

    const activityMap = opts.chassis.getLiveActivity?.() ?? {};
    const openQuestions = readOpenQuestionTickets(opts.chassis);
    const nowMs = nowFn();
    let earliestMs = Infinity;

    for (const w of workers) {
      const act = activityMap[w.sessionId];
      if (!act) { earliestMs = Math.min(earliestMs, threshold); continue; }
      if (act.turnState !== "running" || act.pendingApproval || openQuestions.has(w.ticketId)) continue;
      const silentMs = computeSilentMs(act, nowMs);
      if (silentMs < threshold) {
        notified.delete(w.sessionId);
        earliestMs = Math.min(earliestMs, threshold - silentMs);
        continue;
      }
      if (notified.has(w.sessionId)) continue;
      notified.add(w.sessionId);
      const silentSec = Math.max(1, Math.round(silentMs / 1000));
      const summary =
        `[外骨骼工作台 · 工位进度提醒] 工位 ${w.roleId}（工单 ${w.ticketId}）已安静 ${silentSec} 秒未见新输出或后台进展。` +
        `可先观察，若确认卡住可按需调用 wb_orchestrator(action="recycle", ticketId="${w.ticketId}") 保留现场无损换人继续。`;
      const alert: SilentStallAlert = {
        sessionId: w.sessionId, roleId: w.roleId, ticketId: w.ticketId, silentMs, silentSec,
        ...(act.lastPulseAt ? { lastPulseAt: act.lastPulseAt } : {}),
        ...(act.pulseSource ? { pulseSource: act.pulseSource } : {}),
        summary,
      };
      try { opts.chassis.emit("worker.silent_stall", { event: "worker.silent_stall", ...alert, at: new Date().toISOString() }); } catch { /* isolated */ }
      const notify = opts.notifyCoordinator
        ? () => opts.notifyCoordinator!(alert)
        : () => defaultNotifyCoordinator(opts.chassis, opts.engine, coordRole, alert);
      void Promise.resolve().then(notify).catch(() => {});
    }

    if (Number.isFinite(earliestMs)) {
      const delay = Math.max(15, Math.min(Math.ceil(earliestMs) + 10, 2_147_000_000));
      timer = setTimeout(() => { timer = null; schedule(); }, delay);
      timer.unref?.();
    }
  };

  return {
    schedule,
    dispose: () => { disposed = true; clearTimer(); notified.clear(); },
    hasTimer: () => timer !== null,
  };
}
