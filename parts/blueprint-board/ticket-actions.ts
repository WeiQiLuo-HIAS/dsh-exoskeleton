import { isFinalTicket } from "../../core/ticket-finality.ts";
import { taskRecord } from "../../core/room-record.ts";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TimelineReaderWriter } from "../../core/contracts.ts";
import { BlueprintStore } from "./blueprint.ts";
import { summarizeBatchProgress } from "./ticket-batches.ts";
import {
  assertTicketId, compileWorkerPacket, SAFE_ID,
  validateDependsOn, writeMetaAtomic,
  type DispatchInput, type NodeProgress,
  type PreviewRef, type QuickDispatchInput,
  type TicketCard, type TicketColumn,
  type TicketMeta, type TicketSnapshot,
} from "./ticket-packet.ts";

export { interveneTicket, reworkTicket, submitTicket } from "./ticket-delivery.ts";
export { retireTickets } from "./ticket-retire.ts";

export interface BoardHelpers {
  workspaceDir: string;
  ticketsRoot: string;
  blueprint: BlueprintStore;
  timeline: TimelineReaderWriter;
  emit: (event: string, payload: unknown) => void;
  rel: (path: string) => string;
  readMeta: (dir: string, ticketId: string) => TicketMeta;
  mustFind: (ticketId: string) => { column: TicketColumn; dir: string };
  move: (ticketId: string, from: string, to: TicketColumn) => string;
  nextId: () => string;
  previewRef: (preferredVersionId?: string) => PreviewRef | undefined;
  log: (action: string, ticketId: string, actor: string, summary: string, to?: string, data?: Record<string, unknown>) => void;
  isRoleSkipQa?: (roleId: string) => boolean;
}

function resolveSkipQa(
  roleId: string,
  explicitSkip?: boolean,
  tier?: string,
  isRoleSkipQa?: (roleId: string) => boolean,
): boolean {
  if (typeof explicitSkip === "boolean") return explicitSkip;
  return Boolean(tier === "errand_no_qa" || (roleId && isRoleSkipQa?.(roleId)));
}

export function dispatchTicket(h: BoardHelpers, input: DispatchInput): TicketMeta & { dir: string } {
  const nodeId = typeof input?.nodeId === "string" ? input.nodeId.trim() : "";
  const roleId = typeof input?.roleId === "string" && input.roleId.trim() ? input.roleId.trim() : "worker.dev";
  if (!nodeId) throw new Error("dispatch 需要非空的 nodeId");
  const bp = h.blueprint.load();
  const node = bp.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`未知的蓝图节点：${nodeId}`);
  const ticketId = h.nextId();
  const actor = input.actor?.trim() || "coordinator";
  const reuseFrom = typeof input.reuseFrom === "string" && input.reuseFrom.trim() ? input.reuseFrom.trim() : undefined;
  const dependsOn = validateDependsOn(ticketId, input.dependsOn);
  const held = input.hold === true ? true : undefined;
  const urgent = input.urgent === true ? true : undefined;
  const tier = input.tier === "errand_no_qa" ? "errand_no_qa" : undefined;
  const skipQa = resolveSkipQa(roleId, input.skipQa, tier, h.isRoleSkipQa) ? true : undefined;
  const autoReworkOnFail = input.autoReworkOnFail === true ? true : undefined;
  const maxReworkRounds = typeof input.maxReworkRounds === "number" && Number.isFinite(input.maxReworkRounds) && input.maxReworkRounds >= 1
    ? Math.min(10, Math.floor(input.maxReworkRounds))
    : undefined;
  const autoContinueOnPass = input.autoContinueOnPass === true ? true : undefined;
  const requireHumanDecision = input.requireHumanDecision === true ? true : undefined;
  const dir = join(h.ticketsRoot, "backlog", ticketId);
  const ticketPath = h.rel(join(dir, "ticket.md"));
  const sliceTitle = typeof input?.title === "string" && input.title.trim() ? input.title.trim() : undefined;
  const task = typeof input?.task === "string" && input.task.trim() ? input.task.trim() : undefined;
  const displayTitle = sliceTitle ?? node.title;
  const previewRef = input.previewRef ?? h.previewRef(node.previewVersionId ?? bp.previewVersionId);
  const packet = compileWorkerPacket({
    node, roleId, title: sliceTitle, task, principles: bp.principles,
    previewRef, extraNote: input.extraNote,
  });
  const meta: TicketMeta = {
    ticketId, nodeId, title: displayTitle, roleId, actor, createdAt: new Date().toISOString(), ticketPath,
    ...(input.executionMode === "participants" ? { executionMode: "participants" } : {}),
    ...(skipQa ? { skipQa } : {}), ...(tier ? { tier } : {}), ...(reuseFrom ? { reuseFrom } : {}),
    ...(held ? { held } : {}), ...(urgent ? { urgent } : {}), ...(dependsOn ? { dependsOn } : {}),
    ...(autoReworkOnFail ? { autoReworkOnFail } : {}),
    ...(maxReworkRounds ? { maxReworkRounds } : {}),
    ...(autoContinueOnPass ? { autoContinueOnPass } : {}),
    ...(requireHumanDecision ? { requireHumanDecision } : {}),
  };
  if (meta.executionMode && (skipQa || tier || autoReworkOnFail || autoContinueOnPass || h.isRoleSkipQa?.(roleId))) {
    throw new Error("已有参与者的工单须独立验收，不能跳过验收或自动循环");
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ticket.md"), packet, "utf8");
  writeMetaAtomic(join(dir, "meta.json"), meta);
  const logMsg = sliceTitle && sliceTitle !== node.title
    ? `派发蓝图节点「${node.title}」切片「${sliceTitle}」至 ${roleId}`
    : `派发蓝图节点「${node.title}」至 ${roleId}`;
  h.log("dispatch", ticketId, actor, logMsg, roleId, {
    nodeId, roleId, ...(skipQa ? { skipQa } : {}), ...(tier ? { tier } : {}),
    ...taskRecord(displayTitle, task || node.summary, input.extraNote,
      typeof previewRef === "object" ? previewRef?.versionId : undefined),
    ...(reuseFrom ? { reuseFrom } : {}), ...(held ? { held } : {}), ...(dependsOn ? { dependsOn } : {}),
  });
  const payload = { ...meta, dir };
  h.emit("ticket.dispatched", payload);
  return payload;
}

export function quickTicket(h: BoardHelpers, input: QuickDispatchInput): TicketMeta & { dir: string } {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const goal = typeof input?.goal === "string" ? input.goal.trim() : "";
  const roleId = typeof input?.roleId === "string" && input.roleId.trim() ? input.roleId.trim() : "worker.dev";
  if (!title) throw new Error("quick 工单需要非空的 title");
  if (!goal) throw new Error("quick 工单需要非空的 goal");
  const ticketId = h.nextId();
  const actor = input.actor?.trim() || "coordinator";
  const reuseFrom = typeof input.reuseFrom === "string" && input.reuseFrom.trim() ? input.reuseFrom.trim() : undefined;
  const dependsOn = validateDependsOn(ticketId, input.dependsOn);
  const held = input.hold === true ? true : undefined;
  const urgent = input.urgent === true ? true : undefined;
  const tier = input.tier === "errand_no_qa" ? "errand_no_qa" : undefined;
  const skipQa = resolveSkipQa(roleId, input.skipQa, tier, h.isRoleSkipQa) ? true : undefined;
  const autoReworkOnFail = input.autoReworkOnFail === true ? true : undefined;
  const maxReworkRounds = typeof input.maxReworkRounds === "number" && Number.isFinite(input.maxReworkRounds) && input.maxReworkRounds >= 1
    ? Math.min(10, Math.floor(input.maxReworkRounds))
    : undefined;
  const autoContinueOnPass = input.autoContinueOnPass === true ? true : undefined;
  const requireHumanDecision = input.requireHumanDecision === true ? true : undefined;
  const dir = join(h.ticketsRoot, "backlog", ticketId);
  const ticketPath = h.rel(join(dir, "ticket.md"));
  const verify = typeof input.verifyHint === "string" && input.verifyHint.trim() ? input.verifyHint.trim() : "完成修改后运行真实校验并调 wb_submit 交卷。";
  const note = typeof input.extraNote === "string" && input.extraNote.trim() ? input.extraNote : "";
  const lines = [
    `# 快速工单 · ${title}`,
    `- 角色：\`${roleId}\`${skipQa ? "（免 QA 直结）" : ""}`,
    `- 模式：\`quick\`（一步轻量直派）`,
    `## 目标\n\n${goal}`,
    `## 验收提示\n\n${verify}`,
    ...(note ? [`## 补充说明\n\n${note}`] : []),
    "",
  ];
  const meta: TicketMeta = {
    ticketId, nodeId: "", title, roleId, actor, createdAt: new Date().toISOString(), ticketPath, quick: true,
    ...(skipQa ? { skipQa } : {}), ...(tier ? { tier } : {}), ...(reuseFrom ? { reuseFrom } : {}),
    ...(held ? { held } : {}), ...(urgent ? { urgent } : {}), ...(dependsOn ? { dependsOn } : {}),
    ...(autoReworkOnFail ? { autoReworkOnFail } : {}),
    ...(maxReworkRounds ? { maxReworkRounds } : {}),
    ...(autoContinueOnPass ? { autoContinueOnPass } : {}),
    ...(requireHumanDecision ? { requireHumanDecision } : {}),
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ticket.md"), lines.join("\n\n"), "utf8");
  writeMetaAtomic(join(dir, "meta.json"), meta);
  h.log("quick", ticketId, actor, `轻量直派「${title}」至 ${roleId}`, roleId, {
    quick: true, roleId, ...(skipQa ? { skipQa } : {}), ...(tier ? { tier } : {}),
    ...taskRecord(title, goal, note, undefined, verify),
    ...(reuseFrom ? { reuseFrom } : {}), ...(held ? { held } : {}), ...(dependsOn ? { dependsOn } : {}),
  });
  const payload = { ...meta, dir };
  h.emit("ticket.dispatched", payload);
  return payload;
}

export function releaseTickets(h: BoardHelpers, ticketId?: string, actor = "coordinator"): { released: string[] } {
  const backlogDir = join(h.ticketsRoot, "backlog");
  const targets = ticketId
    ? [assertTicketId(ticketId)]
    : existsSync(backlogDir)
      ? readdirSync(backlogDir).filter((n) => SAFE_ID.test(n) && statSync(join(backlogDir, n)).isDirectory()).sort()
      : [];
  const released: string[] = [];
  for (const id of targets) {
    const dir = join(backlogDir, id);
    if (!existsSync(dir)) { if (ticketId) throw new Error(`工单 ${id} 不在待派列中`); continue; }
    const meta = h.readMeta(dir, id);
    if (!meta.held && !ticketId) continue;
    if (meta.held) { delete meta.held; writeMetaAtomic(join(dir, "meta.json"), meta); }
    released.push(id);
    h.log("release", id, actor, `开闸放行工单 ${id}`, meta.roleId);
  }
  if (released.length > 0) h.emit("ticket.released", { ticketIds: released, actor });
  return { released };
}

export function startTicket(h: BoardHelpers, ticketId: string, actor = "worker", mode?: "participants"): TicketMeta & { column: "in-progress"; dir: string } {
  const id = assertTicketId(ticketId), found = h.mustFind(id);
  if (found.column === "in-progress") {
    const meta = h.readMeta(found.dir, id);
    if (mode && meta.executionMode !== mode) throw new Error("不能接管施工中的调度工单");
    if (!meta.workerSessionId && !meta.slotId) {
      h.emit("ticket.started", {
        ticketId: id,
        roleId: meta.roleId,
        ...(meta.reuseFrom ? { reuseFrom: meta.reuseFrom } : {}),
        ...(meta.urgent ? { urgent: true } : {}),
        ...(meta.skipQa ? { skipQa: true } : {}),
        ...(meta.tier ? { tier: meta.tier } : {}),
        actor,
        dir: found.dir,
      });
    }
    return { ...meta, column: "in-progress", dir: found.dir };
  }
  if (found.column !== "backlog") throw new Error(`工单 ${id} 当前位于 ${found.column}，无法开始施工`);
  const preMeta = h.readMeta(found.dir, id);
  const deps = Array.isArray(preMeta.dependsOn) ? preMeta.dependsOn : [];
  if (deps.length > 0) {
    const unmet = deps.filter((d) => {
      const doneDir = join(h.ticketsRoot, "done", d);
      return !isFinalTicket(doneDir);
    });
    if (unmet.length > 0) {
      throw new Error(`工单 ${id} 前置依赖尚未完成（${unmet.join(", ")}），无法开始施工`);
    }
  }
  if (mode && (preMeta.workerSessionId || preMeta.slotId || preMeta.skipQa || preMeta.tier === "errand_no_qa" ||
    preMeta.autoReworkOnFail || preMeta.autoContinueOnPass || h.isRoleSkipQa?.(preMeta.roleId))) {
    throw new Error("不能接管已派发、自动流转或免验收的工单");
  }
  if (preMeta.held || mode) {
    delete preMeta.held;
    if (mode) preMeta.executionMode = mode;
    writeMetaAtomic(join(found.dir, "meta.json"), preMeta);
  }
  const dir = h.move(id, found.dir, "in-progress"), meta = h.readMeta(dir, id);
  h.log("start", id, actor, `开始施工 ${id}`, meta.roleId);
  h.emit("ticket.started", {
    ticketId: id,
    roleId: meta.roleId,
    ...(meta.reuseFrom ? { reuseFrom: meta.reuseFrom } : {}),
    ...(meta.urgent ? { urgent: true } : {}),
    ...(meta.skipQa ? { skipQa: true } : {}),
    ...(meta.tier ? { tier: meta.tier } : {}),
    actor,
    dir,
  });
  return { ...meta, column: "in-progress", dir };
}

export function buildBoardSnapshot(h: BoardHelpers): TicketSnapshot {
  const doneIds = new Set<string>(
    existsSync(join(h.ticketsRoot, "done"))
      ? readdirSync(join(h.ticketsRoot, "done")).filter((n) => SAFE_ID.test(n) && isFinalTicket(join(h.ticketsRoot, "done", n)))
      : [],
  );
  const scan = (column: TicketColumn): TicketCard[] => {
    const dir = join(h.ticketsRoot, column);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => SAFE_ID.test(name) && statSync(join(dir, name)).isDirectory())
      .sort()
      .map((name) => {
        const itemDir = join(dir, name);
        const meta = h.readMeta(itemDir, name);
        const deps = Array.isArray(meta.dependsOn) ? meta.dependsOn : undefined;
        const unmet = deps && column !== "done" ? deps.filter((d) => !doneIds.has(d)) : undefined;
        const batchProgress = summarizeBatchProgress(meta.batches);
        return {
          ticketId: name, nodeId: meta.nodeId, title: meta.title, roleId: meta.roleId,
          ...(meta.executionMode ? { executionMode: meta.executionMode } : {}),
          createdAt: meta.createdAt, ticketPath: h.rel(join(itemDir, "ticket.md")),
          ...(meta.held ? { held: true } : {}), ...(meta.urgent ? { urgent: true } : {}),
          ...(meta.skipQa ? { skipQa: true } : {}), ...(meta.tier ? { tier: meta.tier } : {}),
          ...(deps?.length ? { dependsOn: deps } : {}), ...(unmet?.length ? { unmetDeps: unmet } : {}),
          ...(meta.workerSessionId ? { workerSessionId: meta.workerSessionId } : {}),
          ...(meta.slotId ? { slotId: meta.slotId } : {}), ...(meta.reworkCount ? { reworkCount: meta.reworkCount } : {}),
          ...(meta.autoReworkOnFail ? { autoReworkOnFail: true } : {}),
          ...(meta.maxReworkRounds ? { maxReworkRounds: meta.maxReworkRounds } : {}),
          ...(meta.autoContinueOnPass ? { autoContinueOnPass: true } : {}),
          ...(meta.requireHumanDecision ? { requireHumanDecision: true } : {}),
          ...(meta.deliveryVersion ? { deliveryVersion: meta.deliveryVersion } : {}),
          ...(meta.deliveredBy ? { deliveredBy: meta.deliveredBy } : {}),
          ...(meta.lastVerification ? { lastVerification: meta.lastVerification } : {}),
          ...(meta.humanDecision ? { humanDecision: meta.humanDecision } : {}),
          ...(existsSync(join(itemDir, "review.md")) ? { hasReview: true } : {}),
          ...(batchProgress ? { batchProgress } : {}),
        };
      });
  };
  const columns = { backlog: scan("backlog"), inProgress: scan("in-progress"), inReview: scan("in-review"), done: scan("done") };
  const nodeProgress: Record<string, NodeProgress> = {};
  for (const key of ["backlog", "inProgress", "inReview", "done"] as const) {
    for (const card of columns[key]) {
      if (!card.nodeId) continue;
      const p = (nodeProgress[card.nodeId] ??= { total: 0, backlog: 0, inProgress: 0, inReview: 0, done: 0, doneRatio: 0 });
      p.total += 1; p[key] += 1;
    }
  }
  for (const progress of Object.values(nodeProgress)) progress.doneRatio = progress.total > 0 ? progress.done / progress.total : 0;
  const archivedDir = join(h.ticketsRoot, "archived");
  const archivedCount = existsSync(archivedDir)
    ? readdirSync(archivedDir).filter((name) => SAFE_ID.test(name) && statSync(join(archivedDir, name)).isDirectory()).length
    : 0;
  return { columns, nodeProgress, archivedCount };
}
