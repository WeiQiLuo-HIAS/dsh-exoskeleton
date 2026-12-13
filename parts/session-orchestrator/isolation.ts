/** Prepare isolated workdirs via chassis worker-prep hooks; auto-fallback to shadow-dir on non-Git dirs for builtin roles. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveWorkbenchDir, type RoleProvider, type TimelineReaderWriter, type WorkerPrepHook } from "../../core/contracts.ts";
import { TimelineStore } from "../../core/timeline.ts";
import type { ReviewTicket } from "./types.ts";

export interface PreparedWorkdir {
  workDir: string;
  driverId: string;
  branch?: string;
  cleanup?: () => Promise<void>;
}

const SHADOW_FALLBACK_NOTICE = "当前目录暂未建 Git 仓库，已自动启用独立副本目录（shadow-dir）隔离施工";

function appendShadowFallbackNotice(
  workspaceDir: string,
  ticketId: string,
  roleId: string,
  timeline?: TimelineReaderWriter,
): void {
  const input = {
    kind: "system" as const,
    topic: ticketId,
    actor: "session-orchestrator",
    summary: `${SHADOW_FALLBACK_NOTICE}（${ticketId}）`,
    data: { ticketId, roleId, requestedIsolation: "git-worktree", actualIsolation: "shadow-dir" },
  };
  try {
    if (timeline) {
      timeline.append(input);
      return;
    }
    new TimelineStore(join(resolveWorkbenchDir(workspaceDir), "timeline.jsonl")).append(input);
  } catch { /* best-effort timeline notice */ }
}

async function tryPrepareWithHooks(
  ticket: ReviewTicket,
  role: RoleProvider,
  isolation: string,
  workspaceDir: string,
  hooks: readonly WorkerPrepHook[],
  slotDir?: string,
): Promise<PreparedWorkdir | undefined> {
  for (const hook of hooks) {
    const res = await hook({
      ticketId: ticket.ticketId,
      roleId: role.id,
      isolation,
      workspaceDir,
      ...(slotDir ? { slotDir } : {}),
      ...(ticket.reuseFrom ? { reuseFrom: ticket.reuseFrom } : {}),
    });
    if (res?.workDir) {
      return {
        workDir: res.workDir,
        driverId: res.driverId,
        ...(res.branch ? { branch: res.branch } : {}),
        ...(res.cleanup ? { cleanup: res.cleanup } : {}),
      };
    }
  }
  return undefined;
}

/** Run registered onPrepareWorker hooks; auto-falls back to shadow-dir when builtin role hits a non-Git workspace. */
export async function prepareTicketWorkdir(
  ticket: ReviewTicket,
  role: RoleProvider,
  workspaceDir: string,
  hooks: readonly WorkerPrepHook[],
  slotDir?: string,
  timeline?: TimelineReaderWriter,
): Promise<PreparedWorkdir> {
  const isolation = (role.runtime.isolation || "none").trim();
  if (isolation === "none") {
    return { workDir: workspaceDir, driverId: "none" };
  }
  if (!hooks.length) {
    if (isolation === "git-worktree") {
      throw new Error(`工单 ${ticket.ticketId} 要求使用 git-worktree 隔离，但未挂载 worktree-isolation 驱动`);
    }
    return { workDir: workspaceDir, driverId: "none" };
  }
  const canShadowFallback =
    isolation === "git-worktree" &&
    ((role as RoleProvider & { builtin?: boolean }).builtin !== false || role.id === "worker.dev");

  let firstErr: unknown;
  try {
    const res = await tryPrepareWithHooks(ticket, role, isolation, workspaceDir, hooks, slotDir);
    if (res) return res;
  } catch (err) {
    firstErr = err;
    const msg = err instanceof Error ? err.message : String(err);
    const shouldRetryShadow =
      canShadowFallback && (/不是可用的 Git 仓库/.test(msg) || !existsSync(join(workspaceDir, ".git")));
    if (!shouldRetryShadow) throw err;
  }

  if (canShadowFallback && (firstErr !== undefined || !existsSync(join(workspaceDir, ".git")))) {
    const shadowRes = await tryPrepareWithHooks(ticket, role, "shadow-dir", workspaceDir, hooks, slotDir);
    if (shadowRes) {
      appendShadowFallbackNotice(workspaceDir, ticket.ticketId, role.id, timeline);
      return shadowRes;
    }
    if (firstErr !== undefined) throw firstErr;
  }

  throw new Error(`工单 ${ticket.ticketId} 未能准备 ${isolation} 隔离工作区`);
}
