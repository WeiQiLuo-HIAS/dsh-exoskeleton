import type { PartDefinition, PartEnv, WorkbenchChassis } from "../../core/contracts.ts";
import { BlueprintStore } from "./blueprint.ts";
import { executePlanAction, optional, raw, text } from "./plan-actions.ts";
import { collectOpenDrafts, createPreviewRouteHandler } from "./preview-route.ts";
import { checkpointTicketBatch, planTicketBatches, type TicketBatchStatus } from "./ticket-batches.ts";
import { deferQuestion, findQuestionHistory, handleSyncQuestionEvent, projectPendingQuestions, resolveQuestion } from "./ticket-questions.ts";
import { createTicketDetailHandler } from "./ticket-route.ts";
import { TicketBoard, compileWorkerPacket, type TicketColumn } from "./tickets.ts";

export { BlueprintStore, TicketBoard, compileWorkerPacket, planTicketBatches, checkpointTicketBatch };
export { inferPreviewKind, collectPreviewItems, buildPreviewMetaPayload } from "./preview-gallery.ts";
export type { PreviewItem, PreviewKind } from "./preview-gallery.ts";
export type { TicketBatch, TicketBatchProgress, TicketBatchResult, TicketBatchStatus } from "./ticket-batches.ts";
export type {
  AdoptDraftInput,
  Blueprint,
  BlueprintNode,
  BlueprintNote,
  CleanupDraftsInput,
  CleanupDraftsResult,
  CommitDraftInput,
  ManagePreviewInput,
  PreviewOp,
  PreviewState,
  PreviewVersion,
  SetOverviewInput,
} from "./blueprint.ts";
export type {
  CompilePacketInput,
  DispatchInput,
  InterveneDelivery,
  InterveneResult,
  NodeProgress,
  PreviewRef,
  QuickDispatchInput,
  RetireTicketsInput,
  RetireTicketsResult,
  TicketBoardOptions,
  TicketCard,
  TicketColumn,
  TicketMeta,
  TicketSnapshot,
} from "./tickets.ts";

const blueprintBoardMount = (chassis: WorkbenchChassis, env: PartEnv): void => {
  const blueprint = new BlueprintStore(env.workspaceDir);
  const board = new TicketBoard({
    workspaceDir: env.workspaceDir,
    blueprint,
    timeline: chassis.timeline,
    emit: (event, payload) => chassis.emit(event, payload),
    isRoleSkipQa: (roleId) => Boolean(chassis.getRoles().find((r) => r.id === roleId)?.skipQa),
  });

  chassis.contributeState?.("tickets", () => board.getSnapshot());
  chassis.contributeState?.("blueprint", () => ({
    ...blueprint.load(),
    scratchpad: collectOpenDrafts(chassis.timeline),
  }));
  chassis.contributeState?.("previews", () => blueprint.loadLivePreview());
  chassis.contributeState?.("questions", () => projectPendingQuestions(chassis.timeline));
  chassis.registerRoute?.("/preview", createPreviewRouteHandler(env.workspaceDir, blueprint), { kind: "prefix" });
  chassis.registerRoute?.(
    "/ticket",
    createTicketDetailHandler({
      ticketsRoot: board.ticketsRoot,
      timeline: chassis.timeline,
      getSessionFeed: (sid) => chassis.getSessionFeed?.(sid) ?? [],
    }),
    { kind: "exact" },
  );

  chassis.registerTool({
    name: "wb_plan",
    description:
      "管理活的设计蓝图（总纲与红线 overview / 分节 commit / 删除 remove / 批注 annotate）、关联草稿（draft / adopt_draft / discard_draft / cleanup_drafts）与原型沙盘（preview，含 register / switch / approve / remove / prune）。",
    roles: ["coordinator"],
    parameters: {
      action: { type: "string", description: "操作类型：overview | draft | commit | remove | annotate | adopt_draft | unadopt_draft | discard_draft | cleanup_drafts | preview", required: true },
      id: { type: "string", description: "蓝图章节 ID（commit / remove / annotate / adopt_draft 可选使用）。" },
      nodeId: { type: "string", description: "目标蓝图章节 ID。" },
      parentId: { type: "string", description: "可选：父蓝图章节 ID，用于多级分节拆解。" },
      topic: { type: "string", description: "草稿关联的蓝图章节 ID 或主题标识（draft / cleanup_drafts 时使用，匹配章节 ID 时会在对应章节旁亮出悬浮草稿钮）。" },
      summary: { type: "string", description: "人话终态描述或草稿正文（draft / commit 时使用，避免塞具体源码实现）。" },
      overview: { type: "string", description: "整套工程的全局简介（overview 时使用）。" },
      principles: { type: "array", description: "设计哲学与不可妥协的红线列表（overview 时使用）。", items: { type: "string" } },
      node: { type: "object", description: "蓝图章节对象，含 id、title、summary（或 form/scenario/capability）及可选 parentId、previewVersionId、dependsOn。" },
      previewVersionId: { type: "string", description: "可选：关联的沙盘原型版本 ID（overview / commit 时使用）。" },
      draftId: { type: "string", description: "草稿事件 ID（commit / adopt_draft / discard_draft 时使用）。" },
      draftIds: { type: "array", description: "批量关闭草稿 ID 列表（cleanup_drafts / discard_draft 时使用）。", items: { type: "string" } },
      beforeIso: { type: "string", description: "可选 ISO 时间戳：仅清理早于此时间的未决草稿（cleanup_drafts 时使用）。" },
      all: { type: "boolean", description: "可选：显式传 true 清理全部未决草稿（cleanup_drafts 时使用）。" },
      mode: { type: "string", description: "adopt_draft 收纳方式：merge（并入正文）| note（留作批注）| new（建为新节）。" },
      title: { type: "string", description: "章节标题或蓝图总标题。" },
      text: { type: "string", description: "批注正文（annotate 时使用）。" },
      whyChanged: { type: "string", description: "本次蓝图变更原因或人类拍板依据（可选）。" },
      reason: { type: "string", description: "可选：草稿清理或预览精简/移除的原因说明。" },
      op: { type: "string", description: "预览子操作：register | switch | approve | remove | prune | list（preview 时使用）。" },
      versionId: { type: "string", description: "原型预览版本 ID（preview 时使用）。" },
      versionIds: { type: "array", description: "批量移除预览登记的版本 ID 列表（preview op=remove 时使用，绝不删除磁盘源文件）。", items: { type: "string" } },
      keepVersionIds: { type: "array", description: "精简预览时显式保留的版本 ID 列表（preview op=prune 时使用）。", items: { type: "string" } },
      keepLatest: { type: "number", description: "精简预览时保留末尾最新 N 条（preview op=prune 时使用，整数 >= 0）。" },
      dedupeByLabel: { type: "boolean", description: "精简预览时按相同 label 去重仅留最新（preview op=prune 时使用）。" },
      includeApproved: { type: "boolean", description: "精简预览时是否允许移除已定稿版本（默认 false 保留已定稿版本）。" },
      replaceSameLabel: { type: "boolean", description: "注册预览时若存在同名 label 条目是否原地更新替代（preview op=register 时使用）。" },
      filePath: { type: "string", description: "工作区内原型文件或图片目录路径（register 时使用）。" },
      label: { type: "string", description: "供界面展示的可读预览标签（可选）。" },
      kind: { type: "string", description: "可选预览类型：web | images | markdown | table（省略时按文件/目录自动识别）。" },
      items: { type: "array", description: "可选多图预览列表（路径字符串或 { path, label } 对象数组）。", items: { type: "object" } },
    },
    execute(args, callCtx) {
      return executePlanAction(chassis, blueprint, args, callCtx, env);
    },
  });

  const offSync = chassis.on("agent.sync", (payload) => {
    try {
      handleSyncQuestionEvent(chassis.timeline, chassis.emit, payload, env.workspaceDir);
    } catch {
      /* isolated */
    }
  });
  chassis.signal.addEventListener("abort", offSync, { once: true });

  chassis.registerTool({
    name: "wb_ticket",
    description: "按蓝图节点拆出施工切片工单（dispatch）或一步轻量直派（quick），支持退役归档陈旧非 done 工单（retire/archive/close）、提问裁决（open_question/defer/resolve_question）与实时干预。",
    roles: ["coordinator", "worker", "qa"],
    parameters: {
      action: {
        type: "string",
        description: "操作类型：dispatch | quick | release | start | rework | retire | intervene | batch_plan | batch_checkpoint | defer | open_question | resolve_question | snapshot（retire 兼容别名 archive / close）",
        required: true,
      },
      nodeId: { type: "string", description: "引用的蓝图章节 ID（dispatch 时必填）。" },
      title: { type: "string", description: "简短工单标题（quick 时必填；dispatch 时可选作该施工切片标题）。" },
      task: { type: "string", description: "可选：同一蓝图章节拆多张单时，本单具体负责的施工做法与范围（dispatch 时使用）。" },
      goal: { type: "string", description: "清晰具体的单步目标描述（quick 时必填）。" },
      verifyHint: { type: "string", description: "可选验收提示（quick 时使用）。" },
      roleId: { type: "string", description: "目标执行代理角色 ID（dispatch/quick 时使用，默认 worker.dev）。" },
      extraNote: { type: "string", description: "可选：附在工单末尾的一两句补充前提。" },
      reuseFrom: { type: "string", description: "可选：传前序工单号（如 T-0001）或 \"last\"，复用热备执行代理原槽位与上下文续跑新分支。" },
      hold: { type: "boolean", description: "可选：设为 true 时暂存进待派池，不立即启动执行代理（待人类开闸 release 后统一启动）。" },
      executionMode: { type: "string", description: "写 participants 表示现有参与者接手，无需新建执行和验收会话。仅适用于 dispatch 和 start，仍须独立验收。" },
      urgent: { type: "boolean", description: "可选：设为 true 时标记为⚡急单，豁免峰谷限流立即派发。" },
      skipQa: { type: "boolean", description: "可选：设为 true 时免除黑盒 QA 验收，调 wb_submit 直接进入 done（worker.errand 默认 true）。" },
      tier: { type: "string", description: "可选分层等级：standard | errand_no_qa（外勤轻骑直结层）。" },
      dependsOn: { type: "array", description: "可选：前置依赖工单 ID 数组（全部进入 done 后才自动解锁启动）。", items: { type: "string" } },
      autoReworkOnFail: { type: "boolean", description: "可选：独立验收 fail 时是否自动退回返工（达到 maxReworkRounds 才请人拍板）。" },
      maxReworkRounds: { type: "number", description: "可选：自动返工最大轮次（默认 3，仅在 autoReworkOnFail 时生效）。" },
      autoContinueOnPass: { type: "boolean", description: "可选：独立验收通过后是否自动解锁放行依赖它的下一张待派工单。" },
      requireHumanDecision: { type: "boolean", description: "可选：标记该事项客观验收之外仍须人类本人做主观拍板。" },
      ticketId: { type: "string", description: "既有工单主键（release / retire 可选；start / rework / intervene 必填；defer 可选关联）。" },
      ticketIds: { type: "array", description: "批量退役归档的工单主键数组（retire 时使用）。", items: { type: "string" } },
      columns: { type: "array", description: "按列筛选退役归档目标（retire 时使用，仅限 backlog / in-progress / in-review，绝不动 done）。", items: { type: "string" } },
      olderThanIso: { type: "string", description: "可选 ISO 时间戳：仅退役创建时间早于该时间的工单（retire 时使用）。" },
      supersededBy: { type: "string", description: "可选：取代该旧工单的新工单号或方案说明（retire 时使用）。" },
      reason: { type: "string", description: "退回返工原因（rework 时必填）或退役归档说明（retire 时可选）。" },
      prefix: { type: "string", description: "可选：追加干预前缀标记（intervene 时使用，默认 \"用户追加\"）。" },
      text: { type: "string", description: "用户实时追加的原始干预指令（intervene 时必填）。" },
      topic: { type: "string", description: "待裁决主题标识（defer 时使用）。" },
      question: { type: "string", description: "需要人类拍板裁决的问题描述（defer 时必填）。" },
      options: { type: "array", description: "可选：供人类参考的候选选项列表（defer 时使用）。", items: { type: "string" } },
      questionId: { type: "string", description: "待裁决问题主键（resolve_question 时必填）。" },
      answer: { type: "string", description: "人类的裁决答案文本（resolve_question 时必填）。" },
      override: { type: "boolean", description: "可选：当问题已有生效决定且提交不同答案时，显式传 true 才会变更并保留原决定追溯。" },
      artifactVersion: { type: "string", description: "可选：将待决问题绑定到具体产物版本号/哈希（defer 时使用）。" },
      currentArtifactVersion: { type: "string", description: "可选：裁决时核对当前产物版本是否与提问时一致（resolve_question 时使用）。" },
      confirmVersionChange: { type: "boolean", description: "可选：产物版本已变时，显式传 true 确认针对新版作决定。" },
      batches: { type: "array", description: "微批次规划数组（batch_plan 时必填，每项含 id/label 及可选 items）。", items: { type: "object" } },
      batchId: { type: "string", description: "微批次编号（batch_checkpoint 时必填，如 B1）。" },
      status: { type: "string", description: "微批次状态（batch_checkpoint 时必填：pending | done | failed）。" },
      artifactPath: { type: "string", description: "本批真实落盘产物路径（batch_checkpoint 可选）。" },
      note: { type: "string", description: "本批完成或失败简短说明（batch_checkpoint 可选）。" },
    },
    async execute(args, callCtx) {
      const action = text(args, "action");
      const actor = callCtx.actor?.trim() || text(args, "actor") || "coordinator";
      const deps = Array.isArray(args.dependsOn) ? (args.dependsOn as string[]) : undefined;
      if (action === "dispatch") {
        return board.dispatch({
          nodeId: text(args, "nodeId"),
          ...(args.executionMode === "participants" ? { executionMode: "participants" as const } : {}),
          roleId: optional(args, "roleId") || "worker.dev",
          title: optional(args, "title"),
          task: raw(args, "task") || undefined,
          extraNote: raw(args, "extraNote") || undefined,
          reuseFrom: optional(args, "reuseFrom"),
          hold: args.hold === true,
          urgent: args.urgent === true,
          ...(typeof args.skipQa === "boolean" ? { skipQa: args.skipQa } : {}),
          ...(args.tier === "errand_no_qa" ? { tier: "errand_no_qa" as const } : {}),
          dependsOn: deps,
          ...(args.autoReworkOnFail === true ? { autoReworkOnFail: true } : {}),
          ...(typeof args.maxReworkRounds === "number" ? { maxReworkRounds: args.maxReworkRounds } : {}),
          ...(args.autoContinueOnPass === true ? { autoContinueOnPass: true } : {}),
          ...(args.requireHumanDecision === true ? { requireHumanDecision: true } : {}),
          actor,
        });
      }
      if (action === "quick") {
        return board.quick({
          title: text(args, "title"),
          goal: raw(args, "goal") || raw(args, "summary"),
          roleId: optional(args, "roleId"),
          verifyHint: raw(args, "verifyHint") || undefined,
          extraNote: raw(args, "extraNote") || undefined,
          reuseFrom: optional(args, "reuseFrom"),
          hold: args.hold === true,
          urgent: args.urgent === true,
          ...(typeof args.skipQa === "boolean" ? { skipQa: args.skipQa } : {}),
          ...(args.tier === "errand_no_qa" ? { tier: "errand_no_qa" as const } : {}),
          dependsOn: deps,
          ...(args.autoReworkOnFail === true ? { autoReworkOnFail: true } : {}),
          ...(typeof args.maxReworkRounds === "number" ? { maxReworkRounds: args.maxReworkRounds } : {}),
          ...(args.autoContinueOnPass === true ? { autoContinueOnPass: true } : {}),
          ...(args.requireHumanDecision === true ? { requireHumanDecision: true } : {}),
          actor,
        });
      }
      if (action === "release") return board.release(optional(args, "ticketId"), actor);
      if (action === "start") return board.start(text(args, "ticketId"), actor, args.executionMode === "participants" ? "participants" : undefined);
      if (action === "rework") return board.rework(text(args, "ticketId"), raw(args, "reason") || raw(args, "text"), actor);
      if (action === "retire" || action === "archive" || action === "close") {
        const ticketIds = Array.isArray(args.ticketIds)
          ? args.ticketIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
          : undefined;
        const columns = Array.isArray(args.columns)
          ? args.columns.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim() as TicketColumn)
          : undefined;
        return board.retire({
          ticketId: optional(args, "ticketId"),
          ...(ticketIds?.length ? { ticketIds } : {}),
          ...(columns?.length ? { columns } : {}),
          olderThanIso: optional(args, "olderThanIso"),
          supersededBy: optional(args, "supersededBy"),
          reason: raw(args, "reason") || raw(args, "note") || raw(args, "text") || undefined,
          actor,
        });
      }
      if (action === "intervene") return board.intervene(text(args, "ticketId"), raw(args, "text") || raw(args, "note"), optional(args, "prefix"));
      if (action === "batch_plan") {
        const res = planTicketBatches(board.ticketsRoot, text(args, "ticketId"), args.batches);
        chassis.timeline.append({
          kind: "ticket", topic: res.ticketId, actor,
          summary: `规划分批存档 ${res.ticketId}（共 ${res.totalCount} 批）`,
          data: { action: "batch_plan", ticketId: res.ticketId, totalCount: res.totalCount, doneCount: res.doneCount },
        });
        chassis.emit("ticket.batch_saved", { event: "ticket.batch_saved", action: "batch_plan", ...res, actor, at: new Date().toISOString() });
        return res;
      }
      if (action === "batch_checkpoint") {
        const batchId = text(args, "batchId");
        const status = (text(args, "status") || "done") as TicketBatchStatus;
        const artifactPath = optional(args, "artifactPath");
        const note = raw(args, "note") || undefined;
        const res = checkpointTicketBatch(board.ticketsRoot, text(args, "ticketId"), batchId, status, artifactPath, note);
        chassis.timeline.append({
          kind: "ticket", topic: res.ticketId, actor,
          summary: `分批存档 ${res.ticketId} · ${batchId}（${res.doneCount}/${res.totalCount}）`,
          data: { action: "batch_checkpoint", ticketId: res.ticketId, batchId, status, ...(artifactPath ? { artifactPath } : {}), doneCount: res.doneCount, totalCount: res.totalCount },
        });
        chassis.emit("ticket.batch_saved", {
          event: "ticket.batch_saved", action: "batch_checkpoint", batchId, status, ...(artifactPath ? { artifactPath } : {}), ...res, actor, at: new Date().toISOString(),
        });
        return res;
      }
      if (action === "defer" || action === "open_question") {
        return deferQuestion(chassis.timeline, chassis.emit, {
          topic: args.topic,
          question: raw(args, "question") || raw(args, "text"),
          options: args.options,
          ticketId: args.ticketId,
          artifactVersion: args.artifactVersion,
          runId: args.runId,
          workflowId: args.workflowId,
          goal: args.goal,
          previousDecision: args.previousDecision,
          changeSummary: args.changeSummary,
          waitingImpact: args.waitingImpact,
          actor,
          workspaceDir: env.workspaceDir,
        });
      }
      if (action === "resolve_question") {
        const qid = typeof args.questionId === "string" ? args.questionId.trim() : "";
        const qRecord = qid ? findQuestionHistory(chassis.timeline, qid)?.question : undefined;
        const previewState = blueprint.loadPreview();
        const previewVersionIds = new Set(
          [
            previewState.currentVersionId,
            previewState.approvedVersionId,
            ...previewState.versions.map((v) => v.versionId),
          ].filter((v): v is string => typeof v === "string" && v.trim().length > 0),
        );
        const qArtifactVer = typeof qRecord?.artifactVersion === "string" ? qRecord.artifactVersion.trim() : "";
        const isBoundPreviewVersion = Boolean(qArtifactVer && previewVersionIds.has(qArtifactVer));
        const isWorkflowQuestion = Boolean(
          qRecord
          && !isBoundPreviewVersion
          && (
            qRecord.runId
            || qRecord.workflowId
            || qRecord.askedBy === "workflow-loop"
            || qRecord.actor === "workflow-loop"
            || qRecord.topic.startsWith("workflow:")
            || qArtifactVer.startsWith("wf-")
          ),
        );
        const latestRegistered = previewState.versions.length > 0
          ? previewState.versions[previewState.versions.length - 1]?.versionId
          : undefined;
        const authoritativeArtifactVersion = isWorkflowQuestion
          ? (qArtifactVer || undefined)
          : (previewState.currentVersionId || latestRegistered || previewState.approvedVersionId || undefined);
        return resolveQuestion(chassis.timeline, chassis.emit, {
          questionId: args.questionId,
          answer: raw(args, "answer") || raw(args, "text"),
          actor,
          workspaceDir: env.workspaceDir,
          override: args.override === true,
          currentArtifactVersion: args.currentArtifactVersion,
          authoritativeArtifactVersion,
          seenArtifactVersion: args.seenArtifactVersion,
          confirmVersionChange: args.confirmVersionChange === true,
        });
      }
      if (action === "snapshot") return board.getSnapshot();
      throw new Error(
        `未知的 wb_ticket 操作：${action || "(空)"}（合法 action：dispatch | quick | release | start | rework | retire | intervene | batch_plan | batch_checkpoint | defer | open_question | resolve_question | snapshot）`,
      );
    },
  });

  chassis.registerTool({
    name: "wb_submit",
    description: "执行代理交卷出口：写入使用说明 usage-guide.md 并将工单原子移入待验列（in-review）。",
    roles: ["worker"],
    parameters: {
      ticketId: { type: "string", description: "既有工单主键。", required: true },
      usageGuide: { type: "string", description: "完整的 Markdown 使用与验证说明。", required: true },
      deliveryVersion: { type: "string", description: "可选：显式指定交付版本号（默认自动递增 v1 / v2 / ...）。" },
      deliverables: { type: "array", description: "可选：本次交付的真实文件或成品入口清单。", items: { type: "string" } },
      dispatchStatus: { type: "string", description: '可选：交付形态；外部工具仅返回已接单时尚未出成品时传 "accepted_only"，将留在执行中不误入成品验收。' },
      actor: { type: "string", description: "可选：显式声明开发交付者身份（供独立验收防自签核验）。" },
    },
    async execute(args, callCtx) {
      const ctxActor = callCtx.actor?.trim() || "";
      const explicitActor = optional(args, "actor");
      const actor = (ctxActor && ctxActor !== "exo_organ" && ctxActor !== "mcp-http" && ctxActor !== "coordinator")
        ? ctxActor
        : (explicitActor || ctxActor || "worker");
      const deliverables = Array.isArray(args.deliverables)
        ? (args.deliverables as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : undefined;
      const dispatchStatus = args.dispatchStatus === "accepted_only" ? "accepted_only" : undefined;
      return board.submit(text(args, "ticketId"), raw(args, "usageGuide"), actor, {
        deliveryVersion: optional(args, "deliveryVersion"),
        deliverables,
        ...(dispatchStatus ? { dispatchStatus } : {}),
      });
    },
  });
};

export const blueprintBoardPart: PartDefinition = {
  id: "blueprint-board",
  name: "蓝图与工单看板",
  summary: "活蓝图与任务看板核心：支持总纲红线、多级章节、原型沙盘版本对照、草稿收纳、工单派发与施工中实时纠偏。",
  requires: [],
  provides: ["tool:wb_plan", "tool:wb_ticket", "tool:wb_submit", "blueprint:confirmed", "tickets:board"],
  standalone: true,
  mount: blueprintBoardMount,
};
