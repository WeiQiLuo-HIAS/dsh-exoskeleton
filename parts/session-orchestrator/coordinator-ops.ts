/** Coordinator auto-ensure, dialogue delivery, and child approval triage helpers. */
import { isBroadcastAddress, isHumanAddress, normalizeAddressToken } from "../../core/pulse-hooks.ts";
import { escalateMobileApproval, resolveMobileApproval } from "../../core/remote-approval.ts";
import type { DialogueDeliveryReceipt } from "./dialogue-route.ts";
import type { EnsureCoordinatorResult } from "./dialogue-targets.ts";
import type { SessionRecorder } from "./host-bind.ts";
import { spawnRoleSession, type SpawnContext } from "./spawn.ts";
import type { SessionStateStore } from "./state.ts";
import type { EnsureResult, SpawnCoordinatorCallback } from "./types.ts";
import { messageOf } from "./util.ts";

export interface AutoEnsureCoordinatorDeps {
  workspaceDir: string;
  coordinatorRoleId: string;
  store: SessionStateStore;
  isDisposed: () => boolean;
  isHostAttached: () => boolean;
  spawnCoordinator?: SpawnCoordinatorCallback;
  spawnContext: () => SpawnContext;
  recorder: SessionRecorder;
  ensureSession: (sessionId: string) => Promise<EnsureResult>;
}

/**
 * Single unified entry to locate or auto-spawn + bind an active coordinator for this workspace.
 * Runs outside the orchestrator's serialized lock so host `spawnCoordinator` -> `ensure()` never deadlocks.
 */
export async function autoEnsureCoordinator(
  deps: AutoEnsureCoordinatorDeps,
  opts: { reason?: string } = {},
): Promise<EnsureCoordinatorResult> {
  if (deps.isDisposed()) return { ok: false, error: "会话编排器已释放" };
  const existing = deps.store.getHostSessionId();
  if (existing && deps.isHostAttached()) {
    return { ok: true, sessionId: existing, autoSpawned: false };
  }
  if (existing) {
    const rebound = await deps.ensureSession(existing);
    if (rebound.hostAttached) return { ok: true, sessionId: existing, autoSpawned: false };
  }
  if (typeof deps.spawnCoordinator === "function") {
    try {
      const sp = await deps.spawnCoordinator({
        reason: opts.reason || "dialogue-auto-start",
        wake: false,
        workspaceDir: deps.workspaceDir,
      });
      const sid = typeof sp?.sessionId === "string" ? sp.sessionId.trim() : "";
      if (sp && sp.ok !== false && sid) {
        if (!deps.isHostAttached() || deps.store.getHostSessionId() !== sid) {
          await deps.ensureSession(sid);
        }
        return { ok: true, sessionId: sid, autoSpawned: true };
      }
      return { ok: false, error: sp?.error || "自动拉起主控会话失败" };
    } catch (err) {
      return { ok: false, error: `自动拉起主控会话失败：${messageOf(err)}` };
    }
  }
  const outcome = await spawnRoleSession(deps.coordinatorRoleId, [], deps.spawnContext(), {
    skipNotify: true,
    cwd: deps.workspaceDir,
  });
  if (!outcome.record) {
    return {
      ok: false,
      error: outcome.failures[0]?.message || "当前工作区尚未绑定主控且无法自动拉起主控会话",
    };
  }
  const sid = outcome.record.sessionId;
  deps.recorder.announceSpawn(outcome.record, opts.reason || "coordinator-auto-start");
  const bound = await deps.ensureSession(sid);
  if (!bound.hostAttached) {
    return { ok: false, error: bound.failed[0]?.message || "主控会话创建成功但绑定失败" };
  }
  return { ok: true, sessionId: sid, autoSpawned: true };
}

export async function deliverDialogueWithCoordinatorEnsure(
  payload: Record<string, unknown>,
  deps: {
    isDisposed: () => boolean;
    isHostAttached: () => boolean;
    ensureCoordinator: (opts?: { reason?: string }) => Promise<EnsureCoordinatorResult>;
    routeSync: (payload: Record<string, unknown>) => Promise<boolean>;
  },
): Promise<DialogueDeliveryReceipt> {
  if (deps.isDisposed()) return { ok: false, delivered: false, error: "会话编排器已释放" };
  const toToken = normalizeAddressToken(payload.to);
  const actor = typeof payload.actor === "string" ? payload.actor : "";
  const isHuman = isHumanAddress(actor);
  if (toToken === "coordinator") {
    const ensured = await deps.ensureCoordinator({ reason: "dialogue-coordinator" });
    if (!ensured.ok || !ensured.sessionId) {
      return {
        ok: false,
        delivered: false,
        error: ensured.error || "当前工作区尚未绑定主控且无法自动拉起主控会话",
      };
    }
    if (ensured.sessionId.startsWith("external:")) {
      return { ok: true, delivered: true, sessionId: ensured.sessionId, ...(ensured.autoSpawned ? { autoSpawned: true } : {}) };
    }
    const delivered = await deps.routeSync(payload);
    if (!delivered) {
      return {
        ok: false,
        delivered: false,
        sessionId: ensured.sessionId,
        ...(ensured.autoSpawned ? { autoSpawned: true } : {}),
        error: "主控会话当前不可达或拒绝接收消息",
      };
    }
    return { ok: true, delivered: true, sessionId: ensured.sessionId, ...(ensured.autoSpawned ? { autoSpawned: true } : {}) };
  }
  let autoSpawned = false;
  if (isBroadcastAddress(toToken) && isHuman && !deps.isHostAttached()) {
    const ensured = await deps.ensureCoordinator({ reason: "dialogue-broadcast" });
    autoSpawned = Boolean(ensured.ok && ensured.autoSpawned);
  }
  const delivered = deps.isHostAttached() || isHuman ? await deps.routeSync(payload) : false;
  return { ok: true, delivered, ...(autoSpawned ? { autoSpawned: true } : {}) };
}

export async function dispatchAgentSyncWithEnsure(
  payload: unknown,
  deps: {
    isDisposed: () => boolean;
    isHostAttached: () => boolean;
    ensureCoordinator: (opts?: { reason?: string }) => Promise<EnsureCoordinatorResult>;
    runSerializedSync: (rec: Record<string, unknown>) => Promise<boolean>;
  },
): Promise<boolean> {
  if (deps.isDisposed() || !payload || typeof payload !== "object") return false;
  const rec = payload as Record<string, unknown>;
  const data = rec.data && typeof rec.data === "object" ? (rec.data as Record<string, unknown>) : undefined;
  if (data?.alreadyRouted === true) return false;
  if (!deps.isHostAttached()) {
    if (!isHumanAddress(rec.actor) || normalizeAddressToken(rec.to) !== "coordinator") return false;
    const ensured = await deps.ensureCoordinator({ reason: "agent-sync-coordinator" });
    if (!ensured.ok || !deps.isHostAttached()) return false;
  }
  return deps.runSerializedSync(rec);
}

export async function executeCoordinatorApprovalTriage(
  args: { approvalId?: string; decision?: string; guidance?: string; reason?: string },
  deps: {
    store: SessionStateStore;
    steerSession: (sessionId: string, roleId: string, message: string) => Promise<void>;
    emit?: (event: string, payload: unknown) => void;
  },
): Promise<Record<string, unknown>> {
  const approvalId = typeof args.approvalId === "string" ? args.approvalId.trim() : "";
  const raw = typeof args.decision === "string" ? args.decision.trim().toLowerCase() : "";
  if (!approvalId) throw new Error("wb_orchestrator(triage_approval) 需要非空的 approvalId");
  if (raw === "approve" || raw === "approved" || raw === "allow") {
    return {
      ok: false,
      approvalId,
      error: "【防误杀硬红线】主控无权代人类批准敏感操作，仅可使用 reject（拦截并指导改用安全方案）或 escalate（升级请人类本人审批）。",
    };
  }
  if (raw === "escalate") {
    const note = typeof args.reason === "string" && args.reason.trim()
      ? args.reason.trim()
      : (typeof args.guidance === "string" ? args.guidance.trim() : "");
    const res = escalateMobileApproval(approvalId, note || undefined);
    try {
      deps.emit?.("remote.approval", { approvalId, triageStage: "human", escalatedBy: "coordinator", ...(note ? { coordinatorNote: note } : {}), at: new Date().toISOString() });
    } catch { /* ignore */ }
    return { ...res, action: "escalate" };
  }
  if (raw === "reject" || raw === "rejected" || raw === "deny" || raw === "dismiss") {
    const guidance = typeof args.guidance === "string" && args.guidance.trim()
      ? args.guidance.trim()
      : (typeof args.reason === "string" ? args.reason.trim() : "");
    const res = resolveMobileApproval(approvalId, "rejected", { actor: "coordinator", ...(guidance ? { guidance } : {}) });
    let guided = false;
    if (res.ok && res.sessionId && guidance) {
      const roleId = res.roleId || deps.store.getSession(res.sessionId)?.roleId || "worker.dev";
      try {
        await deps.steerSession(
          res.sessionId,
          roleId,
          `[DSH 外骨骼工作台 · 主控审批分诊指导 | ${approvalId}]\n你刚才的敏感操作已被主控拦截（未打扰人类）。主控指导：${guidance}\n请勿使用强杀进程命令（优先使用 browser.close()/server.close() 等原生优雅关闭，或跳过无谓清理直接继续推进/交卷）。`,
        );
        guided = true;
      } catch { /* best-effort steer */ }
    }
    return { ...res, action: "reject", guided };
  }
  throw new Error(`triage_approval 的 decision 仅支持 reject 或 escalate（收到：${raw || "空"}）`);
}
