/**
 * Standard L2 Streamable-HTTP JSON-RPC 2.0 MCP endpoint (`daemon/mcp-http-routes.mjs`).
 * Exposes the 4 fixed orthogonal primitives (`exo_memory`, `exo_exec`, `exo_bus`, `exo_organ`)
 * at `POST /api/exoskeleton/mcp` for zero-config clients (Cursor, Claude Desktop, etc.).
 * Pure Node ESM, zero external dependencies.
 */
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isReviewComparePending } from "./review-dispatch.mjs";
import { routeMemorySources } from "./memory-sources-bridge.mjs";
import { generateWriteRequestId } from "./mcp-write-idempotency.mjs";

const MCP_PATH = "/api/exoskeleton/mcp";
const SERVER_NAME = "exoskeleton-core-mcp";
const STAGE1_THRESHOLD_CHARS = 24 * 1024;
const COMPACT_SESSIONS_MAX_BYTES = 4000;
const WB_PLAN_FLAT_KEYS = Object.freeze([
  "title", "content", "summary", "overview", "principles", "sectionId", "id", "nodeId", "parentId",
  "topic", "node", "draftId", "draftIds", "all", "beforeIso", "mode", "text", "whyChanged", "reason",
  "previewHtml", "previewLabel", "previewVersionId", "previewBindings", "draftNote",
  "autoShow", "autoSwitch", "html", "filePath", "versionId", "versionIds",
  "keepVersionIds", "keepLatest", "dedupeByLabel", "includeApproved", "replaceSameLabel",
  "label", "kind", "items", "requestId",
]);
const WB_TICKET_FLAT_KEYS = Object.freeze([
  "ticketId", "ticketIds", "columns", "olderThanIso", "supersededBy", "reason",
  "nodeId", "title", "task", "goal", "verifyHint", "roleId", "extraNote", "reuseFrom",
  "hold", "executionMode", "urgent", "skipQa", "tier", "dependsOn",
  "autoReworkOnFail", "maxReworkRounds", "autoContinueOnPass", "requireHumanDecision",
  "prefix", "text", "topic", "question", "options", "questionId", "answer", "override",
  "artifactVersion", "currentArtifactVersion", "confirmVersionChange",
  "batches", "batchId", "status", "artifactPath", "note", "requestId",
]);
const WB_SUBMIT_FLAT_KEYS = Object.freeze([
  "ticketId", "usageGuide", "deliveryVersion", "deliverables", "dispatchStatus", "actor",
]);
const WB_REVIEW_FLAT_KEYS = Object.freeze([
  "ticketId", "testedVersion", "verdict", "report", "environment", "operations",
  "blueprintCheck", "coveredScope", "uncoveredScope", "missingBlocks", "outsideScope", "actor", "evidence",
]);
const TEAM_SWARM_FLAT_KEYS = Object.freeze([
  "roomId", "text", "alias", "mentions", "title", "status", "owner", "assignee", "reviewer", "branch", "blocked",
  "taskId", "url", "commitSha", "commit", "testedCommitSha", "untestedScope", "summary", "verdict", "note", "comment",
  "prId", "eventId", "requestId", "bindingId", "inviteUri", "displayName",
  "includeSessions", "hostId", "sessionId", "skipBind", "announce", "deliveryId",
]);

function isBlockedSnapshotAutoDir(dirPath) {
  const norm = resolve(String(dirPath || "")).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (!norm) return true;
  if (/^[a-z]:$/i.test(norm) || norm === "/") return true;
  if (/^[a-z]:\/(?:windows|program files(?: \(x86\))?|programdata|system volume information|recovery)(?:\/|$)/i.test(norm)) return true;
  if (/^\/(?:etc|usr|bin|sbin|var|sys|proc|dev|boot|root)(?:\/|$)/.test(norm)) return true;
  return false;
}
const VALID_ORGAN_OPS = Object.freeze([
  "list", "call", "adapter_spec", "assemble", "pin", "surface_state",
  "review_compare", "review_dispatch",
  "extensions", "register_extension", "unregister_extension", "replace_view", "extension_health",
]);
const CORE_TOOL_PRIORITY = Object.freeze(["wb_plan", "wb_ticket", "wb_sync", "wb_surface"]);

export const MCP_HTTP_TOOLS = Object.freeze([
  {
    name: "exo_memory",
    description: "用 catalog 查看已接入的只读外部知识源和旧资料库，sources 只列外部源。指定 sourceId 列文件、search 检索或 tree 看目录。用 read 传回命中的 path 或带行号的 locator 精读原件。旧库用 mountId。另支持盲审检索、probe(隔离只读历史钻取)、propose(演进/提案)、save(保存本机文档或追加事件)、mark_stale(归档)、save_preference/list_preferences/revoke_preference(长期偏好)、save_ephemeral(单次事实)、recall_recipe(召回偏好并提示重核)、sync(换机同步)、hygiene(上下文减脂)、handoff(生成切窗包)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["catalog", "sources", "search", "probe", "read", "tree", "propose", "save", "mark_stale", "save_preference", "list_preferences", "revoke_preference", "save_ephemeral", "recall_recipe", "sync", "hygiene", "handoff"] },
        sourceId: { type: "string", description: "只读外部源编号。catalog 或 sources 列文件，tree 和 search 限定此源，read 可配合相对路径。" },
        mountId: { type: "string", description: "旧资料库编号。请勿和 sourceId 混用。" },
        origin: { type: "string", enum: ["external_source", "vault_mount"] },
        workspaceDir: { type: "string", description: "旧资料库所在项目的绝对目录。" },
        query: { type: "string" }, queries: { type: "array", items: { type: "string" } },
        path: { type: "string", description: "read 可传 files[].virtualPath、命中的路径或行定位符，例如 external/guide/intro.md#L3-8。" },
        lineStart: { type: "number" }, lineEnd: { type: "number" }, maxChars: { type: "number" },
        since: { type: "string" }, until: { type: "string" }, project: { type: "string" }, maxHits: { type: "number" },
        blindReview: { type: "boolean" }, whitelist: { type: "array", items: { type: "string" } },
        content: { type: "string" }, topic: { type: "string" }, summary: { type: "string" }, actor: { type: "string" },
        mode: { type: "string" }, domain: { type: "string" }, reason: { type: "string" },
        includeArchive: { type: "boolean" }, includeTape: { type: "boolean" },
        supersededBy: { type: "string" }, confirmed: { type: "boolean" },
        title: { type: "string" }, rule: { type: "string" }, rules: { type: "array", items: { type: "string" } },
        appliesTo: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "op=save_preference 时的适用范围：默认全局 \"*\"，也支持中文场景词或项目名（如 \"写报告\" 或 [\"论文\", \"PPT\"]）。" },
        includeInactive: { type: "boolean" }, id: { type: "string" }, preferenceId: { type: "string" },
        taskId: { type: "string" }, facts: { type: "object" }, keepRecentTurns: { type: "integer" },
        syncAction: { type: "string" }, syncMode: { type: "string" }, targetDir: { type: "string" }, remoteUrl: { type: "string" },
        messages: { type: "array", items: { type: "object" } }, goal: { type: "string" },
        invariants: { type: "array", items: { type: "string" } }, confirmedFacts: { type: "array", items: { type: "string" } },
        nextActions: { type: "array", items: { type: "string" } }, topK: { type: "number" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_exec",
    description: "直连本机外骨骼中枢查看状态(state)、单项目现场一键恢复(project_resume)、手机伴侣状态(mobile_status)、配对码(mobile_pair)、后台操控手机(mobile)、USB免Wi-Fi激活手机后台副屏(usb_ignite)、列出电脑允许目录近期文件(list_files)、管理预览(preview，支持直传 html/content 1步落盘并自动切换)、改前无损快照与一键撤回(undo)以及登记成品，保存已登记的普通文本时核对手改(artifact_track/artifact_check/artifact_write)。支持显式传 workspaceDir / sessionId。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["state", "project_resume", "mobile_status", "mobile_pair", "mobile", "usb_ignite", "list_files", "preview", "undo", "artifact_track", "artifact_check", "artifact_write"] },
        mobileOp: { type: "string" }, pairAction: { type: "string" }, previewOp: { type: "string", enum: ["list", "register", "switch", "approve", "remove", "prune"] },
        undoOp: { type: "string", enum: ["list", "snapshot", "revert"], description: "op=undo 时的子动作：list（查可撤回快照/提交，默认）| snapshot（普通文件夹改前无损备份，支持 Word/PDF/PPT/文本等 <=20MB 常规文件，直接传绝对 filePath 可自动定位所在目录）| revert（一键无损撤回）。" },
        snapshotId: { type: "string", description: "op=undo 且 undoOp=revert 时可选指定的本地快照 ID。" },
        note: { type: "string", description: "op=undo 且 undoOp=snapshot 时的可选备注标签。" },
        hash: { type: "string", description: "op=undo 且 undoOp=revert 时可选指定撤回的 Git 提交哈希。" },
        mode: { type: "string", description: "op=undo 且 undoOp=revert 时的可选模式（local_snapshot / worktree_dirty / commit_revert）。" },
        files: { type: "array", items: { type: "string" }, description: "op=undo 且 undoOp=snapshot 时可选一次备份的多个文件路径。" },
        serial: { type: "string" }, enableTcpip5555: { type: "boolean" }, limit: { type: "number" },
        app: { type: "string" }, query: { type: "string" }, filePath: { type: "string" }, versionId: { type: "string" },
        versionIds: { type: "array", items: { type: "string" } },
        keepVersionIds: { type: "array", items: { type: "string" } },
        keepLatest: { type: "number" }, dedupeByLabel: { type: "boolean" },
        includeApproved: { type: "boolean" }, replaceSameLabel: { type: "boolean" }, reason: { type: "string" },
        html: { type: "string", description: "op=preview 且 previewOp=register 时可直接传入完整 HTML 字符串（<=512KB），自动落盘并切换返回预览链接。" },
        autoSwitch: { type: "boolean", description: "op=preview 且 previewOp=register 直传 html/content 时是否自动设为当前预览，默认 true。" },
        label: { type: "string" }, kind: { type: "string" }, items: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { path: { type: "string" }, label: { type: "string" } } }] }, description: "op=preview 多图列表：文件路径字符串数组，或 { path, label } 对象数组。" },
        expectedVersion: { type: "string", description: "原先核对的 currentVersionId（可选，建议与 expectedSha256 一起传入以防覆盖手改；冲突时先回读合并）。" },
        expectedSha256: { type: "string", description: "原先核对的 currentSha256（可选，建议传入作为防覆盖基线）。" }, actor: { type: "string" },
        content: { type:"string", description:"artifact_write 传完整 UTF-8 正文（最多 1 MiB）；op=preview 且 previewOp=register 时也可作为 html 别名直出 HTML 预览（<=512KB）。" },
        requestId: { type:"string", description:"保存请求编号。丢回包时保持原号和原参数。" },
        workspaceDir: { type: "string" }, sessionId: { type: "string" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_bus",
    description: "查询能力目录与本机快照(manifest，先查接入条件与当前在线状态)、本机软件/项目/插件资产盘点卡(assets，默认紧凑，支持 refresh=true 重扫)、中枢健康状态(status)、能力明细(capabilities)、可借能力目录(directory)、跨宿主借力(borrow)、列出或按关键词筛选全机在线会话(sessions，找会话优先传 query/keyword，勿传 full=true)、经授权给宿主会话传话并唤醒对方、查投递与签收，排队或注入均不代表已读(send_session/session_status/read_delivery/ack_delivery；传 targetSessionId+wake=\"existing\" 默认直达已有会话不会新建窗口，目标正在忙也会安全排队不打断，唯一 targetSessionId 可自动匹配 targetHostId)、一键生成给外部AI查bug的去噪脱敏改动交接包与高价值完工交接信号(handoff_pack/handoff_ready)、公网E2EE电脑反控手机双向中转与frp隧道状态(mobile_relay/frp_status)、按需读取各工作区当前客观状态快照(overview，供AI需要汇总时调用)、待决项稍后再看(snooze_question)、读写调度规则/专注时段与费用边界(policies/set_policy/check_policy/notify_policy/quiet_digest)、读写共享时间线(sync/timeline)以及仅留离线交接便笺(handoff/inbox/ack_handoff；只留便笺用 tryLiveWake=false，即时传话唤醒请用 send_session)。发件人用 handoff_status 加 noteId 或 idempotencyKey 只读回执。支持显式传 workspaceDir / sessionId。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["manifest", "assets", "status", "capabilities", "directory", "borrow", "sessions", "send_session", "session_status", "read_delivery", "ack_delivery", "handoff_pack", "handoff_ready", "mobile_relay", "frp_status", "overview", "snooze_question", "policies", "set_policy", "check_policy", "notify_policy", "quiet_digest", "sync", "timeline", "handoff", "handoff_status", "inbox", "ack_handoff"] },
        capability: { type: "string" }, targetHostId: { type: "string" }, hostId: { type: "string" }, task: { type: "string" },
        action: { type: "string" }, args: { type: "object" }, dryRun: { type: "boolean" }, idempotent: { type: "boolean" },
        topic: { type: "string" }, message: { type: "string" }, to: { type: "string" },
        targetWorkspaceDir: { type: "string" }, targetSessionId: { type: "string" }, conversationId: { type: "string" }, targetRole: { type: "string" },
        mode: { type: "string", enum: ["existing", "new", "auto"], description: "send_session 模式（传了 targetSessionId 时默认走已有会话不新建窗口，可省略）。" }, model: { type: "string" }, provider: { type: "string" },
        wake: { type: "string", enum: ["existing", "queue"], description: "send_session 发往反重力已有会话时可选：existing 直接唤醒（需目标会话 UUID 和稳定 idempotencyKey，目标正在忙也会安全排入队列不打断当前步骤），queue 仅留信不唤醒。属于项目时传 workspaceDir 绝对目录。" },
        projectId: { type: "string" }, waitForReply: { type: "boolean" }, deliveryId: { type: "string" },
        forHost: { type: "string", description: "read_delivery 的收件或发件宿主筛选。" },
        forSessionId: { type: "string", description: "与 forHost 匹配同一侧的会话。列表仅看未签收项时传 includeAcked=false。" }, status: { type: "string" },
        actor: { type: "string", description: "ack_delivery 必须由指定收件宿主填写原宿主标识，并提供收件 sessionId、workspaceDir 与签收依据。" },
        summary: { type: "string" }, evidence: { type: "string" }, messageSha256: { type: "string", description: "可附上 read_delivery 返回的正文校验值，防止签错版本。" },
        focus: { type: "string" }, maxDiffLines: { type: "number" }, projectName: { type: "string" },
        handoffId: { type: "string" }, summaryLines: { type: "array", items: { type: "string" } },
        changedFilesCount: { type: "number" }, testSummary: { type: "string" }, ack: { type: "boolean" },
        deviceId: { type: "string" }, commandType: { type: "string" }, payload: { type: "object" }, waitForResult: { type: "boolean" },
        fromHost: { type: "string" }, fromSessionId: { type: "string", description: "send_session 的原发件会话，由宿主提供。目标会话使用 targetSessionId、conversationId 或 sessionId。" }, title: { type: "string" },
        attachments: { type: "array", items: { type: "string" } }, idempotencyKey: { type: "string" },
        noteId: { type: "string" }, reply: { type: "string" }, includeAcked: { type: "boolean" }, tryLiveWake: { type: "boolean" },
        timeoutMs: { type: "number" }, questionId: { type: "string" }, snoozed: { type: "boolean" }, until: { type: "string" }, untilIso: { type: "string" },
        policy: { type: "object" }, rule: { type: "object" }, ruleId: { type: "string" }, quietWindow: { type: "object" }, resourceBounds: { type: "object" },
        project: { type: "string" }, extraCost: { type: "boolean" }, priceUnknown: { type: "boolean" },
        isExternalShare: { type: "boolean" }, modelUnavailable: { type: "boolean" }, fallbackModel: { type: "string" },
        kind: { type: "string" }, consume: { type: "boolean" }, ticketId: { type: "string" },
        needDecision: { type: "boolean" }, options: { type: "array", items: { type: "string" } }, markRead: { type: "boolean" },
        refresh: { type: "boolean", description: "op=assets 时传 true 触发实时重扫。" },
        query: { type: "string", description: "op=sessions 时按标题、项目名、宿主名、会话 ID 前缀或最近消息关键词筛选，避免拉全量撑爆输出。" },
        keyword: { type: "string", description: "op=sessions 的 query 兼容别名。" },
        limit: { type: "number", description: "op=sessions 最大返回会话条数（默认紧凑模式最多 20 条）。" },
        full: { type: "boolean", description: "op=manifest / sessions / assets 时传 true 返回完整详单（默认返回紧凑摘要，找会话优先用 query 筛选而非 full=true）。" },
        workspaceDir: { type: "string" }, sessionId: { type: "string" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_organ",
    description: "统一调用外骨骼器官、内核工具与扩展插槽（传 op 或直接传 organId 自动视作 op=\"call\"）：调用内核工具(wb_plan 含 toc/overview/quick/annotate/cleanup_drafts/preview、wb_ticket 含 list/snapshot/dispatch/quick/start/retire、wb_submit、wb_review，均支持顶层平铺传参)、项目协作与群聊(project-team 含 discover/resume/room_send 支持按名点名 to、autoReplyTarget、纯附件 attachments 与自动 requestId)、讨论原话(thought 含 discuss/transcript/reply/stop)、多人跨电脑协作群(team-swarm 含 list/read/reply/task/pr/review)、循环工作流(workflow-loop)、盲审调度与定案(review_dispatch/review_compare)、面板进度装配(assemble/pin/surface_state)与扩展热插拔/整页视图替换(list/extensions/register_extension/unregister_extension/replace_view/extension_health/adapter_spec)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["list", "call", "adapter_spec", "assemble", "pin", "surface_state", "review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension", "replace_view", "extension_health"], description: "操作类型（传了 organId 时可省略，自动视作 call）。" },
        organId: { type: "string", description: "目标工具或器官 ID（wb_plan / wb_ticket / wb_submit / wb_review / project-team / thought / team-swarm / workflow-loop / war-room / adaptive-swarm 或已注册扩展）。" }, action: { type: "string" }, args: { type: "object" }, payload: { type: "object" },
        topic: { type: "string", description: "复核主题。review_compare 提交 topic 和 reviews，传 action=resolve + compareId + choice 定案，省略则读取本项目历史。" },
        compareId: { type: "string", description: "op=review_compare 且 action=resolve 时必填的复核记录编号。" },
        choice: { type: "string", enum: ["adopt_a", "adopt_b", "accept_partial", "merge_compromise", "request_more_evidence", "dismiss", "retry"], description: "op=review_compare 且 action=resolve 时的定案选项。" },
        note: { type: "string", description: "op=review_compare 且 action=resolve 时的可选定案说明。" },
        dryRun: { type: "boolean", description: "op=review_dispatch 时传 true 仅做参数、目标在线态与模型匹配安全预检，绝不发起任何外部会话创建或真实消息投递。" },
        reviews: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: {
          reviewerId: { type: "string" }, reviewer: { type: "string" }, hostId: { type: "string" }, model: { type: "string" }, verdict: { type: "string" }, summary: { type: "string" },
          previewVersionId: { type: "string" }, previewUrl: { type: "string" },
          claims: { type: "array", items: { type: "object", properties: { field: { type: "string" }, value: { type: "string" }, citation: { type: "string" } } } },
        } } },
        targets: {
          type: "array",
          minItems: 2,
          maxItems: 12,
          items: {
            type: "object",
            properties: {
              hostId: { type: "string" },
              organId: { type: "string" },
              model: { type: "string" },
              provider: { type: "string" },
              reviewerId: { type: "string" },
              mode: { type: "string", enum: ["new", "existing", "auto"] },
              action: { type: "string" },
            },
          },
          description: "review_dispatch 需至少两个目标，各传 hostId 或 organId，以及可选 model / provider。",
        },
        prompt: { type: "string" }, content: { type: "string" }, title: { type: "string" }, summary: { type: "string" },
        text: { type: "string", description: "wb_plan(action=annotate) 时的批注正文（请传 text 字段）。" },
        sectionId: { type: "string" },
        previewBindings: {
          anyOf: [
            { type: "object", additionalProperties: true },
            { type: "array", items: { type: "object", additionalProperties: true } },
          ],
          description: "op=review_compare 顶层预览绑定（支持对象如 { A: 'verA', B: 'verB' } 或数组 [{ label, versionId }]）。",
        },
        previewHtml: { type: "string" }, previewLabel: { type: "string" },
        draftNote: { type: "string" }, autoShow: { type: "boolean" },
        artifactPaths: { type: "array", items: { type: "string" } },
        fields: { type: "array", items: { type: "string" } }, timeoutMs: { type: "number" }, requireIndependentModels: { type: "boolean" },
        id: { type: "string" }, extensionId: { type: "string" }, name: { type: "string" }, description: { type: "string" },
        slot: { type: "string", enum: ["view", "organ", "tool", "panel_widget"] },
        slotType: { type: "string", enum: ["stage_tab", "side_widget", "ai_tool"] },
        slotTypes: { type: "array", items: { type: "string", enum: ["stage_tab", "side_widget", "ai_tool"] } },
        hostKind: { type: "string", enum: ["local_web", "mcp_app", "micro_html"] },
        url: { type: "string" }, endpoint: { type: "string" }, healthUrl: { type: "string" }, htmlPath: { type: "string" },
        boundWorkspaces: { type: "array", items: { type: "string" } },
        replacesDefaultView: { type: "string", enum: ["blueprint", "preview", "progress", "vault", "memory", ""] },
        whenToUse: { type: "string" }, mcpApp: { type: "object", additionalProperties: true },
        persist: { type: "boolean" }, replaces: { type: "string" },
        view: { type: "string" }, viewKey: { type: "string" }, restoreBuiltin: { type: "boolean" },
        capabilities: { type: "array", items: { type: "string" } },
        includeBuiltin: { type: "boolean", description: "op=extensions 时传 true 返回完整内置成熟度清单（默认紧凑不重复输出）。" },
        includeDisabled: { type: "boolean", description: "op=extensions 时传 true 一并返回已停用扩展。" },
        idempotent: { type: "boolean" },
        moduleId: { type: "string", description: "op=pin 时要固定或取消固定的界面模块 ID。" },
        pinned: { type: "boolean", description: "op=pin 时设为 true 固定、false 取消固定。" },
        pin: {
          anyOf: [
            { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } },
            { type: "array", items: { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } } },
          ],
          description: "op=assemble 时可选顺带固定或取消固定模块（如 { moduleId: 'preview', pinned: true }）。",
        },
        modules: {
          type: "array",
          items: { type: "string" },
          description: "要显示的功能模块 ID（glass/mobile/memory/preview/undo/fleet/blueprint/decision/rooms/assets 或已装扩展）。省略时保留现有展开模块。",
        },
        dismiss: {
          type: "array",
          items: { type: "string" },
          description: "要收起的临时功能模块 ID。",
        },
        customCards: { type: "array", items: { type: "object" } }, dismissCards: { type: "array", items: { type: "string" } },
        reason: { type: "string" }, taskGlass: { type: "object" },
        goal: { type: "string" }, attentionState: { type: "string" }, attentionText: { type: "string" },
        lastActionSummary: { type: "string" }, lastActionAt: { type: "string" },
        stepUpdate: {
          type: "object",
          properties: { title: { type: "string" }, status: { type: "string" }, detail: { type: "string" }, elapsedSec: { type: "number" } },
          description: "op=assemble 时按 title 原地增量更新或追加单步任务进度。",
        },
        steps: { type: "array", items: { type: "object", properties: { title: { type: "string" }, status: { type: "string" }, detail: { type: "string" }, elapsedSec: { type: "number" } } } },
        lanes: { type: "array", items: { type: "object" } },
        artifacts: { type: "array", items: { type: "object" } },
        ticketId: { type: "string", description: "wb_ticket / wb_submit / wb_review 顶层平铺工单号。" },
        ticketIds: { type: "array", items: { type: "string" }, description: "wb_ticket(retire) 批量退役工单号列表。" },
        columns: { type: "array", items: { type: "string" }, description: "wb_ticket(retire) 按列筛选退役。" },
        olderThanIso: { type: "string" }, supersededBy: { type: "string" },
        nodeId: { type: "string" }, draftId: { type: "string" }, draftIds: { type: "array", items: { type: "string" } },
        all: { type: "boolean", description: "wb_plan(cleanup_drafts) 传 true 清空全部未决草稿。" }, beforeIso: { type: "string" },
        usageGuide: { type: "string" }, deliverables: { type: "array", items: { type: "string" } },
        deliveryVersion: { type: "string" }, verdict: { type: "string" }, report: { type: "string" },
        roomId: { type: "string", description: "team-swarm 目标群 ID。" },
        groupId: { type: "string", description: "project-team 自建群 ID。" }, global: { type: "boolean" },
        to: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "群聊点名或 thought 讨论同伴（本群唯一名字或成员编号，1~4 人）。" },
        from: { type: "string", description: "thought(discuss) 起点几字原话。" },
        mentionTargets: { type: "array", items: { type: "string" } }, autoReplyTarget: { type: "boolean" },
        attachments: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", additionalProperties: true }] } },
        detail: { type: "string" }, keepWorking: { type: "boolean" }, done: { type: "boolean" },
        requestId: { type: "string" }, replyTo: { type: "string" },
        scope: { type: "string", description: "thought(stop) 传 sharing 仅停共享不停整帖。" },
        tail: { type: "number" }, budgetChars: { type: "number" },
        alias: { type: "string" }, mentions: { type: "array", items: { type: "string" } },
        owner: { type: "string" }, assignee: { type: "string" }, reviewer: { type: "string" }, branch: { type: "string" },
        blocked: { type: "boolean" }, taskId: { type: "string" }, commitSha: { type: "string" }, commit: { type: "string" },
        testedCommitSha: { type: "string" }, untestedScope: { type: "string" }, comment: { type: "string" },
        eventId: { type: "string" }, bindingId: { type: "string" }, deliveryId: { type: "string" }, prId: { type: "string" },
        workspaceDir: { type: "string" }, sessionId: { type: "string" },
      },
      additionalProperties: true,
    },
  },
]);

const okTool = (text, structuredContent) => ({ content: [{ type: "text", text }], structuredContent });
const errTool = (msg, detail = {}) => ({ isError: true, content: [{ type: "text", text: `操作未完成：${msg}` }], structuredContent: { ok: false, error: msg, ...detail } });

function extractWsCtx(args = {}) {
  const ctx = {};
  if (typeof args.workspaceDir === "string" && args.workspaceDir.trim()) ctx.workspaceDir = args.workspaceDir.trim();
  if (typeof args.sessionId === "string" && args.sessionId.trim()) ctx.sessionId = args.sessionId.trim();
  return ctx;
}

// A misplaced selector must not silently turn inbox(id) into a list or
// drop wake=queue from a reply. Normalize a single unambiguous envelope.
function teamArguments(input) {
  if (input.args!==undefined && input.payload!==undefined)
    throw new Error("project-team 请只用 args 或兼容的 payload，不能同时提供。");
  const base=input.args!==undefined ? input.args : input.payload!==undefined ? input.payload : {};
  if (!base || typeof base!=="object" || Array.isArray(base))
    throw new Error("project-team 的 args 必须为对象");
  const params={...base};
  const action=String(input.action||base.action||"").trim().toLowerCase();
  const fields=action.startsWith("room_") ?
    ["roomId","groupId","global","sentRequestId","messageId","cursor","replyTo","refMessageId","refVersionId",
      "threadId","placement","notify","recipients","recipientRefs","targetIds","targets","broadcast","mentionSessionIds","mentions","mentionIds","participantId","targetSessionId","targetHostId",
      "to","mentionTargets","autoReplyTarget","attachments","detail","keepWorking","done",
      "text","summary","milestone","needsHuman","requestId"] :
    ["deliveryId","requestId","messageSha256","directionRef","wake","targetHostId","targetSessionId",
      ...(action==="align"?["note"]:[]),
      ...(action==="request_status"?["requestIds","operation"]:[]),
      ...(["send","ack","reply","wake","inbox"].includes(action)?["message","summary","allowReply"]:[])];
  for(const key of fields) {
    if (!Object.hasOwn(input,key)) continue;
    if (Object.hasOwn(params,key) && JSON.stringify(params[key])!==JSON.stringify(input[key]))
      throw new Error(key+" 在顶层和 args 中不一致，请保留一份。");
    params[key]=input[key];
  }
  return params;
}

function mergeStrictKeys(args, base, keys) {
  for (const k of keys) {
    if (args[k] === undefined) continue;
    if (base[k] !== undefined && JSON.stringify(base[k]) !== JSON.stringify(args[k])) {
      throw new Error(`参数 ${k} 在顶层与 args 中同时提供且值不一致，请只保留一份。`);
    }
    if (base[k] === undefined) base[k] = args[k];
  }
}

function extractOrganArgs(args = {}) {
  const base = args.args && typeof args.args === "object" && !Array.isArray(args.args)
    ? { ...args.args }
    : (args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? { ...args.payload } : {});
  const organId = String(args.organId || "").trim();
  if (organId === "wb_plan") {
    mergeStrictKeys(args, base, WB_PLAN_FLAT_KEYS);
    if (args.previewOp !== undefined && base.op === undefined) {
      base.op = args.previewOp;
    }
  }
  if (organId === "wb_ticket") mergeStrictKeys(args, base, WB_TICKET_FLAT_KEYS);
  if (organId === "wb_submit") mergeStrictKeys(args, base, WB_SUBMIT_FLAT_KEYS);
  if (organId === "wb_review") mergeStrictKeys(args, base, WB_REVIEW_FLAT_KEYS);
  if (organId === "team-swarm") mergeStrictKeys(args, base, TEAM_SWARM_FLAT_KEYS);
  return base;
}

export function buildCompactSessionsPayload(raw = {}, opts = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawSessions = Array.isArray(src.sessions) ? src.sessions : [];
  const rawHosts = Array.isArray(src.hosts) ? src.hosts : [];
  const rawQuery = typeof opts.query === "string" && opts.query.trim()
    ? opts.query.trim()
    : (typeof opts.keyword === "string" ? opts.keyword.trim() : "");
  const terms = rawQuery ? rawQuery.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const explicitLimit = typeof opts.limit === "number" && Number.isFinite(opts.limit) && opts.limit > 0
    ? Math.min(200, Math.floor(opts.limit))
    : 0;
  const trimStr = (v, max = 140) => {
    const s = typeof v === "string" ? v.trim() : "";
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };
  const projectSession = (s) => ({
    hostId: trimStr(s?.hostId, 40),
    id: trimStr(s?.id || s?.sessionId, 80),
    title: trimStr(s?.title, 80),
    runState: trimStr(s?.runState || "RUN_STATE_IDLE", 32),
    workspaceDir: trimStr(s?.workspaceDir || s?.cwd, 180),
    updatedAt: trimStr(s?.updatedAt || s?.updateTime, 48),
    ...(s?.lastMessagePreview ? { lastMessagePreview: trimStr(s.lastMessagePreview, 80) } : {}),
  });
  const matchesQuery = (s) => {
    if (terms.length === 0) return true;
    const hay = [
      s?.title, s?.projectName, s?.workspaceDir, s?.cwd, s?.id, s?.sessionId, s?.hostId, s?.hostName, s?.lastMessagePreview,
    ].filter(Boolean).join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  };
  const runStateRank = (runState) => {
    const upper = String(runState || "").trim().toUpperCase();
    if (upper === "RUN_STATE_RUNNING" || upper === "RUNNING" || upper === "WORKING" || upper === "BUSY") return 2;
    if (upper === "RUN_STATE_WAITING" || upper === "WAITING" || upper === "ACTIVE") return 1;
    return 0;
  };
  const updatedAtMs = (val) => {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    const s = String(val || "").trim();
    if (!s) return 0;
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : 0;
  };
  const includeModels = terms.length === 0;
  const compactHosts = rawHosts.map((h) => {
    const dedupModels = [];
    const seenKeys = new Set();
    if (includeModels && Array.isArray(h?.models)) {
      for (const m of h.models) {
        const mid = trimStr(typeof m === "string" ? m : m?.id, 64);
        if (!mid) continue;
        const prov = typeof m === "object" && m ? trimStr(m.provider, 48) : "";
        const k = `${prov.toLowerCase()}::${mid.toLowerCase()}`;
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        const label = typeof m === "object" && m && m.label ? trimStr(m.label, 48) : "";
        dedupModels.push({
          id: mid,
          ...(prov ? { provider: prov } : {}),
          ...(label ? { label } : {}),
        });
        if (dedupModels.length >= 10) break;
      }
    }
    return {
      hostId: trimStr(h?.hostId, 40),
      hostName: trimStr(h?.hostName || h?.hostId, 60),
      online: Boolean(h?.online),
      callable: Boolean(h?.callable),
      sessionCount: Number(h?.sessionCount ?? (Array.isArray(h?.sessions) ? h.sessions.length : 0)),
      ...(dedupModels.length > 0 ? { models: dedupModels } : {}),
    };
  });
  const filteredRaw = terms.length > 0 ? rawSessions.filter(matchesQuery) : rawSessions;
  const allProjected = filteredRaw.map(projectSession).sort((a, b) => {
    const rankDiff = runStateRank(b.runState) - runStateRank(a.runState);
    if (rankDiff !== 0) return rankDiff;
    const timeDiff = updatedAtMs(b.updatedAt) - updatedAtMs(a.updatedAt);
    if (timeDiff !== 0) return timeDiff;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });
  const cappedProjected = explicitLimit > 0 ? allProjected.slice(0, explicitLimit) : allProjected;
  const assemble = (sessions, hosts, truncated = false) => ({
    ok: src.ok !== false,
    compact: true,
    hostCount: compactHosts.length,
    sessionCount: allProjected.length,
    totalSessionCount: rawSessions.length,
    ...(rawQuery ? { query: rawQuery } : {}),
    hosts,
    sessions,
    ...(truncated || allProjected.length > sessions.length ? { truncated: true, returnedSessions: sessions.length } : {}),
  });
  let out = assemble(cappedProjected, compactHosts, false);
  if (Buffer.byteLength(JSON.stringify(out), "utf8") <= COMPACT_SESSIONS_MAX_BYTES) return out;
  for (const limit of [24, 16, 10, 6, 3]) {
    out = assemble(cappedProjected.slice(0, limit), compactHosts, true);
    if (Buffer.byteLength(JSON.stringify(out), "utf8") <= COMPACT_SESSIONS_MAX_BYTES) return out;
  }
  const leanHosts = compactHosts.map((h) => ({
    hostId: h.hostId,
    online: h.online,
    callable: h.callable,
    sessionCount: h.sessionCount,
    ...(h.models ? { models: h.models.slice(0, 6).map((m) => ({ id: m.id, ...(m.provider ? { provider: m.provider } : {}) })) } : {}),
  }));
  return assemble(cappedProjected.slice(0, 3), leanHosts, true);
}

export function mountMcpHttpRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountMcpHttpRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const cortex = opts.cortex;
  const writeIdempotency = opts.writeIdempotency || null;
  const invokeKernelTool = typeof opts.invokeKernelTool === "function" ? opts.invokeKernelTool : null;
  const managePreview = typeof opts.managePreview === "function" ? opts.managePreview : null;
  const callOrgan = typeof opts.callOrgan === "function" ? opts.callOrgan : null;
  const resolveWorkspace = typeof opts.resolveWorkspace === "function" ? opts.resolveWorkspace : null;
  const getCapabilities = typeof opts.getCapabilities === "function" ? opts.getCapabilities : () => ({ ok: true, connectedShells: [] });
  const getAdapterSpec = typeof opts.getAdapterSpec === "function" ? opts.getAdapterSpec : () => ({ ok: true });
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : () => ({});
  const getHotOrganIds = typeof opts.getHotOrganIds === "function" ? opts.getHotOrganIds : () => [];
  const getUnreadHandoffs = typeof opts.getUnreadHandoffs === "function" ? opts.getUnreadHandoffs : () => [];
  const getActivePolicies = typeof opts.getActivePolicies === "function" ? opts.getActivePolicies : () => null;
  const getRecentCompares = typeof opts.getRecentCompares === "function" ? opts.getRecentCompares : () => [];
  const getExtensionsSummary = typeof opts.getExtensionsSummary === "function" ? opts.getExtensionsSummary : () => null;
  const version = String(opts.version || "0.7.0");
  const { readJsonBody, sendJson } = opts;

  function buildLiveCues(state, workspaceDir, sessionId = "") {
    const questions = Array.isArray(state?.questions) ? state.questions : [];
    const openDrafts = Array.isArray(state?.blueprint?.scratchpad) ? state.blueprint.scratchpad : [];
    const inReview = Array.isArray(state?.tickets?.columns?.inReview) ? state.tickets.columns.inReview : [];
    const unreadHandoffs = workspaceDir ? (getUnreadHandoffs(workspaceDir, sessionId) || []) : [];
    const pol = getActivePolicies();
    const recentCompares = workspaceDir ? (getRecentCompares(workspaceDir) || []) : [];
    const pendingCompares = recentCompares.filter((c) => isReviewComparePending(c));
    const conflictCompares = pendingCompares.filter((c) => Array.isArray(c?.conflicts) && c.conflicts.length > 0);
    const incompleteCompares = pendingCompares.filter((c) => !Array.isArray(c?.conflicts) || c.conflicts.length === 0);
    const nextHints = [];
    if (unreadHandoffs.length > 0) {
      const first = unreadHandoffs[0];
      nextHints.push(`收到 ${unreadHandoffs.length} 条未签收交接便笺（最新：「${first.title}」，来自 ${first.fromHost}）；读完后可调 exo_bus(op="ack_handoff", noteId="${first.noteId}") 签收。`);
    }
    if (questions.length > 0) {
      nextHints.push(`当前项目有 ${questions.length} 项待人类拍板事项（如「${questions[0].topic}」），禁止替人类代签。`);
    }
    if (conflictCompares.length > 0) {
      nextHints.push(`有 ${conflictCompares.length} 项多方独立复核存在分歧（如「${conflictCompares[0].topic}」），请保持并列呈递交人拍板，不以投票代人定案。`);
    }
    if (incompleteCompares.length > 0) {
      nextHints.push(`有 ${incompleteCompares.length} 项多方复核尚未收齐有效独立回复（如「${incompleteCompares[0].topic}」），请由人类确认按已有结果收口或归档。`);
    }
    if (pol?.resourceBounds?.noExtraCost) {
      nextHints.push("用户已开启「不要额外花钱」边界，付费外部服务调用前必须先经 exo_bus(op=\"check_policy\") 校验。");
    }
    if (pol?.quietWindow?.currentlyActive) {
      nextHints.push(`当前处于专注时段（${pol.quietWindow.label || "免打扰"}，已暂存 ${pol.quietWindow.heldCount || 0} 条非阻断提醒），后台任务继续运行，不要打断人类。`);
    }
    if (inReview.length > 0) {
      const t = inReview[0];
      nextHints.push(`有 ${inReview.length} 项交付待独立验收（如 ${t.ticketId} ${t.deliveryVersion || ""}，交付者：${t.deliveredBy || "worker"}），请由独立验收者调用 wb_review 实操验证。`);
    }
    if (openDrafts.length > 0) {
      nextHints.push(`蓝图草稿本还有 ${openDrafts.length} 条待定想法（修订正文不会自动关闭草稿，需显式 adopt_draft / discard_draft）。`);
    }
    return {
      pendingHumanDecisionCount: questions.length,
      openDraftsCount: openDrafts.length,
      inReviewTicketCount: inReview.length,
      unreadHandoffCount: unreadHandoffs.length,
      unreadHandoffs: unreadHandoffs.slice(0, 6).map((n) => ({
        noteId: n.noteId,
        title: n.title,
        fromHost: n.fromHost,
        deliveryStatus: n.deliveryStatus,
        summary: String(n.message || "").slice(0, 220),
        createdAt: n.createdAt,
      })),
      inReviewTickets: inReview.slice(0, 6).map((t) => ({
        ticketId: t.ticketId,
        title: t.title,
        deliveryVersion: t.deliveryVersion || "v1",
        deliveredBy: t.deliveredBy || "",
      })),
      openDrafts: openDrafts.slice(0, 8).map((d) => ({
        draftId: d.id,
        topic: d.topic,
        summary: String(d.summary || "").slice(0, 120),
      })),
      nextHints,
    };
  }

  async function dispatchInternal(method, path, body) {
    let status = 200;
    const chunks = [];
    const synReq = { method, url: path, headers: { host: "127.0.0.1", "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" }, ...(body !== undefined ? { body } : {}) };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(c) { if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8")); },
      end(c) { if (c !== undefined) this.write(c); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  async function resolveWsOrErr(wsCtx) {
    if (!resolveWorkspace) return { ok: true, workspaceDir: wsCtx.workspaceDir || "" };
    const res = await resolveWorkspace(wsCtx);
    if (!res || res.ok === false) {
      return { ok: false, error: res?.error || "无法解析目标工作区", reason: res?.reason || "invalid_workspace" };
    }
    return { ok: true, workspaceDir: String(res.workspaceDir || wsCtx.workspaceDir || ""), entry: res.entry, kernel: res.kernel };
  }

  async function readStateFor(wsCtx) {
    const wsRes = await resolveWsOrErr(wsCtx);
    if (!wsRes.ok) return wsRes;
    const snap = await Promise.resolve(getStateSnapshot({ ...wsCtx, ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}) }));
    if (snap && snap.ok === false && snap.error) {
      return { ok: false, error: snap.error, reason: snap.reason || "state_error" };
    }
    const state = snap && typeof snap === "object" ? snap : {};
    const workspaceDir = String(state.workspaceDir || wsRes.workspaceDir || "");
    return { ok: true, workspaceDir, state };
  }

  function applyStage1Guard(toolName, args, result) {
    if (!cortex || !result || !Array.isArray(result.content)) return result;
    if (toolName === "exo_memory" && args?.op === "read" && String(args?.path || "").startsWith("tape/blobs/")) return result;
    let lastBlob = null;
    const nextContent = result.content.map((blk) => {
      if (blk?.type !== "text" || typeof blk.text !== "string" || Buffer.byteLength(blk.text, "utf8") <= STAGE1_THRESHOLD_CHARS) return blk;
      const ext = cortex.externalizeLargeOutput({ content: blk.text, label: toolName, source: "mcp_http", thresholdChars: STAGE1_THRESHOLD_CHARS });
      if (!ext?.externalized) return blk;
      lastBlob = { fileId: ext.fileId, path: ext.relativePath, bytes: ext.bytes, lineCount: ext.lineCount };
      const head = blk.text.slice(0, 600);
      return { type: "text", text: `${head}\n...\n${ext.pointer}\nHTTP 读取：GET /api/exoskeleton/memory/blobs/${ext.fileId}` };
    });
    if (!lastBlob) return { ...result, content: nextContent };
    const sc = result.structuredContent && typeof result.structuredContent === "object" ? { ...result.structuredContent, externalizedBlob: lastBlob } : { externalizedBlob: lastBlob };
    return { ...result, content: nextContent, structuredContent: sc };
  }

  async function runTool(name, args = {}) {
    const rawOp = String(args.op || "").trim().toLowerCase();
    const op = (name === "exo_organ" && !rawOp && typeof args.organId === "string" && args.organId.trim())
      ? "call"
      : rawOp;
    if (name === "exo_organ" && ["review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension", "replace_view", "extension_health"].includes(op)) {
      const nested = extractOrganArgs(args);
      if (typeof args.workspaceDir === "string" && typeof nested.workspaceDir === "string" &&
          args.workspaceDir.trim() && nested.workspaceDir.trim() && relative(args.workspaceDir.trim(), nested.workspaceDir.trim())) {
        return errTool("请核对 workspaceDir 和 args.workspaceDir，两个目录必须一致。", { reason: "workspace_conflict" });
      }
      args = { ...nested, ...args };
    }
    if(name==="exo_organ" && op==="call" && String(args.organId||"").trim()==="project-team") {
      let params;
      try {params=teamArguments(args);} catch(e) {return errTool(e.message,{reason:"invalid_project_fields"});}
      if (Object.hasOwn(params,"workspaceDir")) {
        const inner=params.workspaceDir, outer=args.workspaceDir;
        if (typeof inner!=="string" || !isAbsolute(inner) ||
            (outer!==undefined && (typeof outer!=="string" || !isAbsolute(outer) || relative(inner,outer))))
          return errTool("请提供一致的绝对目录 workspaceDir。",{reason:"workspace_conflict"});
        args={...args,workspaceDir:inner};
        delete params.workspaceDir;
      }
      args={...args,args:params};
      delete args.payload;
    }
    const wsCtx = extractWsCtx(args);
    if (name === "exo_memory") {
      const routed = await routeMemorySources(op, args, { cortex, invokeKernelTool, wsCtx, okTool, errTool });
      if (routed) return routed;
      if (!cortex) return errTool("本地记忆引擎未就绪");
      if (op === "probe") { const d = cortex.probeHistory(args); return okTool(d.summary || JSON.stringify(d, null, 2), { ok: true, op, backend: "cortex", data: d }); }
      if (op === "propose") {
        const d = cortex.propose(args);
        if (d.blocked || d.ok === false) return errTool(d.error || "提案未提交", { op, backend: "cortex", data: d });
        return okTool(d.message || `已更新 ${d.path || args.path}`, { ok: true, op, backend: "cortex", data: d });
      }
      if (op === "save") {
        const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
        if (cleanPath) {
          const content = typeof args.content === "string" ? args.content : String(args.summary || "");
          if (!content.trim()) return errTool("exo_memory(save) 保存文档时需要提供非空的 content");
          const d = cortex.propose({ ...args, path: cleanPath, content, mode: "upsert" });
          if (d.blocked || d.ok === false) return errTool(d.error || "文档未保存", { op, backend: "cortex", data: d });
          return okTool(d.message || `已保存文档：${d.path || cleanPath}`, { ok: true, op, backend: "cortex", data: d });
        }
        const topic = typeof args.topic === "string" ? args.topic.trim() : "";
        const summary = typeof args.summary === "string" ? args.summary.trim() : String(args.content || "").trim();
        if (!topic || !summary) return errTool("exo_memory(save) 需要提供 path + content 或 topic + summary");
        const d = cortex.appendTape({ source: args.actor || "mcp_http", domain: args.domain || "general", sessionId: topic, text: `${topic}：${summary}` });
        return okTool(`已追加记忆事件记录：${topic}`, { ok: true, op, backend: "cortex", data: d });
      }
      if (op === "mark_stale") {
        const d = cortex.markStale({ ...args, actor: args.actor || "human", confirmed: args.confirmed === true });
        if (d.blocked || d.ok === false) return errTool(d.error || "操作受阻", { op, backend: "cortex", data: d });
        return okTool(`已归档 ${args.path}`, { ok: true, op, backend: "cortex", data: d });
      }
      if (op === "save_preference") {
        const d = cortex.savePreference(args);
        if (!d?.ok) return errTool(d?.error || "保存长期偏好失败", d);
        const receipt = {
          ok: true,
          id: d.id,
          ...(d.deduplicated ? { deduplicated: true } : {}),
          title: d.preference?.title || "",
          appliesTo: d.preference?.appliesTo || ["*"],
          rules: d.preference?.rules || [],
          filePath: d.filePath || "",
        };
        return okTool(JSON.stringify(receipt, null, 2), d);
      }
      if (op === "list_preferences") {
        const d = cortex.listPreferences({ includeInactive: args.includeInactive === true });
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "revoke_preference") {
        const d = cortex.revokePreference(args);
        if (!d?.ok) return errTool(d?.error || "撤回长期偏好失败", d);
        return okTool(JSON.stringify({ ok: true, id: d.id, active: d.active ?? false, ...(d.deleted ? { deleted: true } : {}) }, null, 2), d);
      }
      if (op === "save_ephemeral") {
        const d = cortex.saveEphemeralFacts(args);
        if (!d?.ok) return errTool(d?.error || "记录单次任务事实失败", d);
        return okTool(JSON.stringify({ ok: true, taskId: d.taskId, scope: d.scope, isolatedInTape: true, filePath: d.filePath }, null, 2), d);
      }
      if (op === "recall_recipe") {
        const d = cortex.recallRecipe(args);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "hygiene") {
        const d = cortex.runContextHygiene(args);
        const compactOut = {
          ok: d?.ok !== false,
          totalSavedTokens: Number(d?.totalSavedTokens || 0),
          beforeTokens: d?.beforeTokens,
          afterTokens: d?.afterTokens,
          stages: d?.stages,
          ...(Array.isArray(d?.messages) ? { messages: d.messages } : {}),
          ...(Array.isArray(d?.externalized) && d.externalized.length > 0 ? { externalized: d.externalized } : {}),
        };
        return okTool(JSON.stringify(compactOut, null, 2), d);
      }
      if (op === "handoff") { const d = cortex.buildCleanLoopHandoff(args); return okTool(d.handoffPrompt, d); }
      if (op === "sync") {
        const act = String(args.syncAction || args.action || "status").trim().toLowerCase();
        const d = act === "configure" ? cortex.configureSync({ mode: args.syncMode || args.mode, targetDir: args.targetDir, remoteUrl: args.remoteUrl, branch: args.branch })
          : act === "sync" ? cortex.runSync(args) : act === "restore" ? cortex.restoreFromSync(args) : cortex.getSyncStatus();
        return okTool(JSON.stringify(d, null, 2), { ok: d.ok !== false, op, syncAction: act, backend: "cortex", data: d });
      }
      return errTool(`未知的 exo_memory 操作：${op}`);
    }
    if (name === "exo_exec") {
      if (op === "state") {
        const r = await readStateFor(wsCtx);
        if (!r.ok) return errTool(r.error, { reason: r.reason });
        const nodeCount = Array.isArray(r.state?.blueprint?.nodes) ? r.state.blueprint.nodes.length : 0;
        const previewCount = Array.isArray(r.state?.previews?.versions) ? r.state.previews.versions.length : 0;
        const liveCues = buildLiveCues(r.state, r.workspaceDir, wsCtx.sessionId || "");
        const lines = [
          `工作区：${r.workspaceDir}`,
          `蓝图节点：${nodeCount} 个 · 预览版本：${previewCount} 个 · 待拍板：${liveCues.pendingHumanDecisionCount} 项 · 未决草稿：${liveCues.openDraftsCount} 条 · 待验收：${liveCues.inReviewTicketCount} 单 · 未签收便笺：${liveCues.unreadHandoffCount} 封`,
          ...liveCues.nextHints.map((h) => `提示：${h}`),
        ];
        return okTool(lines.join("\n"), {
          ok: true, op, workspaceDir: r.workspaceDir, state: r.state, liveCues,
        });
      }
      if (op === "mobile_status") { const r = await dispatchInternal("GET", "/api/exoskeleton/mobile/status"); return okTool(JSON.stringify(r.data, null, 2), r.data); }
      if (op === "mobile_pair") { const r = await dispatchInternal("GET", "/api/workbench-v2/mobile/pair-uri"); return okTool(`6位连接码：${r.data?.pairCode || ""}\n配对链接：${r.data?.pairUri || ""}`, r.data); }
      if (op === "mobile" && invokeKernelTool) {
        const wsRes = await resolveWsOrErr(wsCtx);
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const { op: _o, mobileOp, workspaceDir: _w, sessionId: _s, ...rest } = args;
        const d = await invokeKernelTool("wb_mobile", { op: mobileOp || "bg_catalog", ...rest }, { actor: "mcp-http", role: "coordinator", ...wsCtx });
        return okTool(JSON.stringify(d, null, 2), { ok: d?.ok !== false, op, workspaceDir: wsRes.workspaceDir, data: d });
      }
      if (op === "preview" && (managePreview || invokeKernelTool)) {
        const previewOp = String(args.previewOp || "list").trim().toLowerCase();
        if (previewOp === "list") {
          const r = await readStateFor(wsCtx);
          if (!r.ok) return errTool(r.error, { reason: r.reason });
          const previews = r.state?.previews || { currentVersionId: null, approvedVersionId: null, versions: [] };
          return okTool(`工作区：${r.workspaceDir}\n${JSON.stringify(previews, null, 2)}`, {
            ok: true, op, previewOp, workspaceDir: r.workspaceDir, data: previews, previews,
          });
        }
        const wsRes = await resolveWsOrErr(wsCtx);
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const previewArgs = {
          action: "preview",
          op: previewOp,
          ...(args.filePath ? { filePath: args.filePath } : {}),
          ...(args.html !== undefined ? { html: args.html } : {}),
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.autoSwitch !== undefined ? { autoSwitch: args.autoSwitch } : {}),
          ...(args.versionId ? { versionId: args.versionId } : {}),
          ...(Array.isArray(args.versionIds) ? { versionIds: args.versionIds } : {}),
          ...(Array.isArray(args.keepVersionIds) ? { keepVersionIds: args.keepVersionIds } : {}),
          ...(typeof args.keepLatest === "number" ? { keepLatest: args.keepLatest } : {}),
          ...(args.dedupeByLabel === true ? { dedupeByLabel: true } : {}),
          ...(args.includeApproved === true ? { includeApproved: true } : {}),
          ...(args.replaceSameLabel === true ? { replaceSameLabel: true } : {}),
          ...(args.reason ? { reason: args.reason } : {}),
          ...(args.label ? { label: args.label } : {}),
          ...(args.kind ? { kind: args.kind } : {}),
          ...(Array.isArray(args.items) ? { items: args.items } : {}),
        };
        const isGuardedPreviewOp = previewOp === "remove" || previewOp === "prune";
        const effectivePreviewReqId = isGuardedPreviewOp
          ? (args.requestId === undefined ? generateWriteRequestId("exo-prev") : args.requestId)
          : undefined;
        const runPreviewCall = async () => (managePreview
          ? await managePreview({ ...args, previewOp }, { actor: "mcp-http", role: "coordinator", ...wsCtx })
          : await invokeKernelTool("wb_plan", previewArgs, { actor: "mcp-http", role: "coordinator", ...wsCtx }));
        let d;
        let previewReplay = false;
        if (isGuardedPreviewOp && writeIdempotency) {
          const { requestId: _ignoredReq, ...fpArgs } = previewArgs;
          const guarded = await writeIdempotency.execute({
            requestId: effectivePreviewReqId,
            opKey: `preview.${previewOp}`,
            scopeKey: wsRes.workspaceDir,
            payload: fpArgs,
            run: runPreviewCall,
          });
          if (!guarded.ok) {
            return errTool(guarded.error || "预览清理原号保护拦截了重复写入。", {
              ok: false,
              reason: guarded.reason || "request_id_rejected",
              ...(guarded.requestId ? { requestId: guarded.requestId } : {}),
              workspaceDir: wsRes.workspaceDir,
            });
          }
          d = guarded.result;
          previewReplay = guarded.replay === true;
        } else {
          d = await runPreviewCall();
        }
        if (d && d.ok === false && d.error) return errTool(d.error, { ...d, ...(effectivePreviewReqId ? { requestId: effectivePreviewReqId } : {}), workspaceDir: wsRes.workspaceDir });
        if (previewOp === "register" && args.autoSwitch !== false && d?.autoSwitched !== true && d?.versionId) {
          const sw = managePreview
            ? await managePreview({ previewOp: "switch", versionId: d.versionId, workspaceDir: d.workspaceDir || wsRes.workspaceDir }, { actor: "mcp-http", role: "coordinator", ...wsCtx }).catch(() => null)
            : await invokeKernelTool("wb_plan", { action: "preview", op: "switch", versionId: d.versionId }, { actor: "mcp-http", role: "coordinator", ...wsCtx }).catch(() => null);
          if (sw && sw.ok !== false) {
            d = { ...d, currentVersionId: sw.currentVersionId || d.versionId, autoSwitched: true };
          }
        }
        const hitWs = String(d?.workspaceDir || wsRes.workspaceDir || "");
        const outPreview = {
          ok: true,
          op,
          previewOp,
          workspaceDir: hitWs,
          ...(effectivePreviewReqId ? { requestId: effectivePreviewReqId } : {}),
          ...(previewReplay ? { replay: true } : {}),
          data: d,
        };
        return okTool(`工作区：${hitWs}${effectivePreviewReqId ? ` · requestId=${effectivePreviewReqId}` : ""}${previewReplay ? " · replay" : ""}\n${JSON.stringify(d, null, 2)}`, outPreview);
      }
      if (op === "undo") {
        const undoOp = String(args.undoOp || args.action || "list").trim().toLowerCase();
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        let targetWs = wsRes.workspaceDir || "";
        const rawSingleFile = typeof args.filePath === "string" && args.filePath.trim()
          ? args.filePath.trim()
          : (typeof args.file === "string" && args.file.trim() ? args.file.trim() : "");
        if (!targetWs && rawSingleFile && isAbsolute(rawSingleFile) && (undoOp === "list" || undoOp === "revert")) {
          const inferredDir = dirname(resolve(rawSingleFile));
          if (isBlockedSnapshotAutoDir(inferredDir)) {
            return errTool(`拒绝自动定位到受保护的系统目录或磁盘根目录（${inferredDir}），请明确指定合法的工作目录。`, { reason: "blocked_auto_snapshot_dir" });
          }
          targetWs = inferredDir;
        }
        if (undoOp === "list") {
          const qs = targetWs ? `?workspaceDir=${encodeURIComponent(targetWs)}` : "";
          const r = await dispatchInternal("GET", `/api/exoskeleton/undo/list${qs}`);
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "查询可撤回列表失败", d);
          return okTool(JSON.stringify(d, null, 2), d);
        }
        if (undoOp === "snapshot") {
          const rawFiles = Array.isArray(args.files)
            ? args.files
            : (typeof args.filePath === "string" && args.filePath.trim()
              ? [args.filePath.trim()]
              : (typeof args.file === "string" && args.file.trim() ? [args.file.trim()] : []));
          let snapshotWs = targetWs;
          let files = rawFiles;
          if (!snapshotWs && rawFiles.length > 0) {
            const firstAbs = typeof rawFiles[0] === "string" ? rawFiles[0].trim() : "";
            if (firstAbs && isAbsolute(firstAbs)) {
              const inferredDir = dirname(resolve(firstAbs));
              const relList = [];
              let allInside = true;
              for (const item of rawFiles) {
                const s = typeof item === "string" ? item.trim() : "";
                if (!s) continue;
                const abs = isAbsolute(s) ? resolve(s) : resolve(inferredDir, s);
                const rel = relative(inferredDir, abs);
                if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
                  allInside = false;
                  break;
                }
                relList.push(rel.split(sep).join("/"));
              }
              if (allInside && relList.length > 0) {
                if (isBlockedSnapshotAutoDir(inferredDir)) {
                  return errTool(`拒绝自动定位到受保护的系统目录或磁盘根目录（${inferredDir}），请明确指定合法的工作目录。`, { reason: "blocked_auto_snapshot_dir" });
                }
                snapshotWs = inferredDir;
                files = relList;
              }
            }
          }
          const label = typeof args.note === "string" && args.note.trim()
            ? args.note.trim()
            : (typeof args.label === "string" ? args.label.trim() : "");
          const effectiveSnapReqId = args.requestId === undefined ? generateWriteRequestId("exo-snap") : args.requestId;
          const r = await dispatchInternal("POST", "/api/exoskeleton/undo/snapshot", {
            ...(snapshotWs ? { workspaceDir: snapshotWs } : {}),
            files,
            ...(label ? { label } : {}),
            requestId: effectiveSnapReqId,
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "拍下本地备份快照失败", { ...d, requestId: effectiveSnapReqId });
          return okTool(d.message || JSON.stringify(d, null, 2), { ...d, requestId: d.requestId || effectiveSnapReqId });
        }
        if (undoOp === "revert") {
          const effectiveRevReqId = args.requestId === undefined ? generateWriteRequestId("exo-rev") : args.requestId;
          const r = await dispatchInternal("POST", "/api/exoskeleton/undo/revert", {
            ...(targetWs ? { workspaceDir: targetWs } : {}),
            ...(args.snapshotId ? { snapshotId: String(args.snapshotId) } : {}),
            ...(args.hash ? { hash: String(args.hash) } : {}),
            ...(args.mode ? { mode: String(args.mode) } : {}),
            requestId: effectiveRevReqId,
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "执行一键撤回失败", { ...d, requestId: effectiveRevReqId });
          return okTool(d.message || JSON.stringify(d, null, 2), { ...d, requestId: d.requestId || effectiveRevReqId });
        }
        return errTool(`未知的 undoOp：${undoOp}（合法值：list | snapshot | revert）`);
      }
      if (op === "project_resume") {
        const wsRes = await resolveWsOrErr(wsCtx);
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const qs = wsRes.workspaceDir ? `?workspaceDir=${encodeURIComponent(wsRes.workspaceDir)}` : "";
        const r = await dispatchInternal("GET", `/api/exoskeleton/project/resume${qs}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "恢复项目现场失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "usb_ignite") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/mobile/usb-ignite", {
          ...(args.serial ? { serial: String(args.serial) } : {}),
          enableTcpip5555: args.enableTcpip5555 !== false,
        });
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "USB 免 Wi-Fi 激活手机后台副屏失败", d);
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      if (op === "list_files") {
        const qs = new URLSearchParams();
        if (typeof args.limit === "number" && Number.isFinite(args.limit)) qs.set("limit", String(Math.max(1, Math.min(100, Math.floor(args.limit)))));
        if (typeof args.kind === "string" && args.kind.trim()) qs.set("kind", args.kind.trim());
        const r = await dispatchInternal("GET", `/api/exoskeleton/mobile/files/recent${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "查询电脑近期共享文件失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "artifact_track" || op === "artifact_check" || op === "artifact_write") {
        if (op === "artifact_write" && !(typeof args.workspaceDir === "string" && isAbsolute(args.workspaceDir)))
          return errTool("保存时请明确指定项目绝对目录。",{reason:"workspace_required",written:false});
        if (op === "artifact_write" && opts.isArtifactWorkspaceOpen && !opts.isArtifactWorkspaceOpen(wsCtx.workspaceDir))
          return errTool("请先打开项目并核对现稿，保存不能自动打开其他工作区。written=false",
            {reason:"artifact_workspace_not_open",written:false,overwriteBlocked:true});
        const wsRes = await resolveWsOrErr(wsCtx);
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const endpoint = "/api/exoskeleton/artifact/" + op.slice("artifact_".length);
        const r = await dispatchInternal("POST", endpoint, { ...args, workspaceDir: wsRes.workspaceDir });
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "成品守卫检查失败", d);
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      return errTool(`未知或不可用的 exo_exec 操作：${op}`);
    }
    if (name === "exo_bus") {
      if (!op) {
        const hint = args.targetSessionId || args.message
          ? '（例如发消息请传 op: "send_session"）'
          : (args.query || args.keyword ? '（例如找会话请传 op: "sessions"）' : '（例如 manifest | sessions | send_session | directory | borrow | status）');
        return errTool(`exo_bus 缺少必填参数 op${hint}`);
      }
      if (op === "manifest") {
        const qs = new URLSearchParams();
        const wantFull = args.full === true || args.compact === false;
        if (!wantFull) qs.set("compact", "1");
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        const r = await dispatchInternal("GET", `/api/exoskeleton/agent/manifest${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "读取 Agent 全知目录失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "assets") {
        const wantCompact = args.full !== true;
        if (args.refresh === true) {
          const r = await dispatchInternal("POST", "/api/exoskeleton/assets/refresh", { compact: wantCompact });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "刷新本机资产盘点卡失败", d);
          return okTool(JSON.stringify(d, null, 2), d);
        }
        const qs = wantCompact ? "?compact=1" : "";
        const r = await dispatchInternal("GET", `/api/exoskeleton/assets${qs}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "读取本机资产盘点卡失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "status") { const h = await dispatchInternal("GET", "/health"); const c = getCapabilities(); return okTool(`中枢在线（端口 ${h.data?.port || 0}）`, { ok: true, health: h.data, capabilities: c }); }
      if (op === "capabilities") { const c = getCapabilities(); return okTool(JSON.stringify(c, null, 2), c); }
      if (op === "directory") { const r = await dispatchInternal("GET", "/api/workbench-v2/capabilities/directory"); return okTool(JSON.stringify(r.data, null, 2), r.data); }
      if (op === "borrow") {
        const r = await dispatchInternal("POST", "/api/workbench-v2/bus/borrow", { ...args, fromHost: args.fromHost || "mcp-http" });
        const d = r.data || {};
        if (d.ok === false && d.reason !== "no_provider" && d.reason !== "not_callable") return errTool(d.error || d.reply || d.message || "借力未成功", d);
        return okTool(d.reply || d.message || d.error || JSON.stringify(d), d);
      }
      if (op === "sync" && invokeKernelTool) {
        const wsRes = await resolveWsOrErr(wsCtx);
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const d = await invokeKernelTool("wb_sync", {
          to: args.to || "broadcast", topic: args.topic, message: args.message,
          ...(args.ticketId ? { ticketId: args.ticketId } : {}),
          ...(typeof args.urgent === "boolean" ? { urgent: args.urgent } : {}),
          ...(typeof args.needDecision === "boolean" ? { needDecision: args.needDecision } : {}),
          ...(Array.isArray(args.options) ? { options: args.options } : {}),
        }, { actor: "mcp-http", role: "coordinator", ...wsCtx });
        return okTool(`已写入共享时间线（工作区：${wsRes.workspaceDir}，主题：${args.topic}）`, {
          ok: true, op, workspaceDir: wsRes.workspaceDir, data: d,
        });
      }
      if (op === "timeline") {
        const r = await readStateFor(wsCtx);
        if (!r.ok) return errTool(r.error, { reason: r.reason });
        const tail = Array.isArray(r.state?.timelineTail) ? r.state.timelineTail.slice(-20) : [];
        const questions = Array.isArray(r.state?.questions) ? r.state.questions : [];
        const liveCues = buildLiveCues(r.state, r.workspaceDir, wsCtx.sessionId || "");
        return okTool(`工作区：${r.workspaceDir}\n${JSON.stringify({ workspaceDir: r.workspaceDir, timeline: tail, questions, unreadHandoffs: liveCues.unreadHandoffs, nextHints: liveCues.nextHints }, null, 2)}`, {
          ok: true, op, workspaceDir: r.workspaceDir, timeline: tail, questions, unreadHandoffs: liveCues.unreadHandoffs, liveCues,
        });
      }
      if (op === "sessions") {
        const qs = new URLSearchParams();
        if (args.hostId || args.targetHostId) qs.set("hostId", String(args.hostId || args.targetHostId));
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        const r = await dispatchInternal("GET", `/api/exoskeleton/sessions${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "查询会话列表失败", { ...d, ok: false });
        const rawQuery = typeof args.query === "string" && args.query.trim()
          ? args.query.trim()
          : (typeof args.keyword === "string" ? args.keyword.trim() : "");
        const explicitLimit = typeof args.limit === "number" && Number.isFinite(args.limit) && args.limit > 0
          ? Math.min(200, Math.floor(args.limit))
          : 0;
        let out;
        if (args.full === true) {
          if (rawQuery || explicitLimit) {
            const terms = rawQuery ? rawQuery.toLowerCase().split(/\s+/).filter(Boolean) : [];
            const list = Array.isArray(d.sessions) ? d.sessions : [];
            const filtered = terms.length > 0
              ? list.filter((s) => {
                  const hay = [s?.title, s?.projectName, s?.workspaceDir, s?.cwd, s?.id, s?.sessionId, s?.hostId, s?.hostName, s?.lastMessagePreview]
                    .filter(Boolean).join(" ").toLowerCase();
                  return terms.every((t) => hay.includes(t));
                })
              : list;
            const sliced = explicitLimit ? filtered.slice(0, explicitLimit) : filtered;
            out = { ...d, ...(rawQuery ? { query: rawQuery } : {}), sessionCount: filtered.length, totalSessionCount: list.length, returnedSessions: sliced.length, sessions: sliced };
          } else {
            out = d;
          }
        } else {
          out = buildCompactSessionsPayload(d, { query: rawQuery, limit: explicitLimit });
        }
        return okTool(JSON.stringify(out, null, 2), out);
      }
      if (op === "send_session") {
        const autoGeneratedKey = args.idempotencyKey === undefined ? `exo-send-${randomUUID().slice(0, 12)}` : "";
        const body = {
          ...args,
          ...(autoGeneratedKey ? { idempotencyKey: autoGeneratedKey } : {}),
          fromHost: args.fromHost || args.actor || "mcp-http",
        };
        const rawTargetSid = String(body.targetSessionId || body.sessionId || body.conversationId || "").trim();
        const rawTargetHost = String(body.targetHostId || body.hostId || "").trim();
        // Auto-resolve targetHostId when caller supplies a unique targetSessionId without specifying host
        if (rawTargetSid && !rawTargetHost && body.mode !== "new") {
          const lookup = await dispatchInternal("GET", "/api/exoskeleton/sessions");
          const list = Array.isArray(lookup.data?.sessions) ? lookup.data.sessions : [];
          const low = rawTargetSid.toLowerCase();
          const exact = list.filter((s) => String(s?.id || s?.sessionId || "").trim().toLowerCase() === low);
          const matched = exact.length > 0
            ? exact
            : (low.length >= 6 ? list.filter((s) => String(s?.id || s?.sessionId || "").trim().toLowerCase().startsWith(low)) : []);
          if (matched.length === 1 && matched[0]?.hostId) {
            body.targetHostId = String(matched[0].hostId).trim();
            body.targetSessionId = String(matched[0].id || matched[0].sessionId || rawTargetSid).trim();
          } else if (matched.length > 1) {
            return errTool("目标会话前缀命中了多个会话，请指定完整 targetHostId 与 targetSessionId。", {
              ok: false,
              reason: "ambiguous_target_session",
              candidates: matched.slice(0, 6).map((s) => ({ hostId: s.hostId, sessionId: s.id || s.sessionId, title: s.title || "" })),
            });
          }
        }
        const r = await dispatchInternal("POST", "/api/exoskeleton/sessions/send", body);
        const d = r.data || {};
        const usedKey = body.idempotencyKey || d.idempotencyKey || "";
        if (r.status >= 400 || d.ok !== true || !d.deliveryId)
          return errTool(d.error || "未确认投递编号，请先回查原请求，勿重发。", { ...d, ...(usedKey ? { idempotencyKey: usedKey } : {}), ok: false });
        const receipt = [d.deliveryId, d.deliveryStatus, d.wake?.state, d.ackStatus, usedKey ? `key=${usedKey}` : ""].filter(Boolean).join(" · ");
        const hint = !body.fromSessionId && !d.delivery?.fromSessionId
          ? "本次没有原发件会话地址，无法按投递编号定向回信。" : "";
        return okTool([d.message, receipt, "命令受理或排队不代表已读，签收请按原投递编号核对。", hint].filter(Boolean).join("\n"),
          { ...d, ...(usedKey ? { idempotencyKey: usedKey } : {}), ...(hint ? { replyHint: hint } : {}) });
      }
      if (op === "session_status") {
        const qs = new URLSearchParams();
        const targets = [args.conversationId, args.targetSessionId, args.sessionId].filter(Boolean).map(value => String(value).trim());
        if (new Set(targets).size > 1) return errTool("目标会话编号不一致，请核对原投递。", { reason: "target_mismatch" });
        if (args.deliveryId) qs.set("deliveryId", String(args.deliveryId));
        if (targets.length) qs.set("conversationId", targets[0]);
        if (args.hostId || args.targetHostId) qs.set("hostId", String(args.hostId || args.targetHostId));
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        const r = await dispatchInternal("GET", `/api/exoskeleton/sessions/status${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true) return errTool(d.error || "未确认对应的会话或投递状态", { ...d, ok: false });
        if (args.deliveryId && d.delivery?.deliveryId !== args.deliveryId)
          return errTool("未取得对应编号的投递记录，请核对原件。", { reason: "delivery_mismatch" });
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "read_delivery") {
        const qs = new URLSearchParams();
        if (args.deliveryId) qs.set("deliveryId", String(args.deliveryId));
        if (args.forHost || args.hostId) qs.set("forHost", String(args.forHost || args.hostId));
        if (args.forSessionId || args.sessionId) qs.set("forSessionId", String(args.forSessionId || args.sessionId));
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        if (typeof args.includeAcked === "boolean") qs.set("includeAcked", String(args.includeAcked));
        const r = await dispatchInternal("GET", `/api/exoskeleton/sessions/delivery${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true) return errTool(d.error || "读取跨会话完整投递失败", { ...d, ok: false });
        if (args.deliveryId && d.delivery?.deliveryId !== args.deliveryId)
          return errTool("投递编号与所取原件不符，请核对原件。", { reason: "delivery_mismatch" });
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "ack_delivery") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/sessions/ack", {
          deliveryId: args.deliveryId || args.id,
          status: args.status || "acknowledged",
          actor: args.actor || args.fromHost || "mcp-http",
          requireSessionId: true,
          ...(wsCtx.workspaceDir ? { workspaceDir: wsCtx.workspaceDir } : {}),
          ...(args.messageSha256 ? { messageSha256: args.messageSha256 } : {}),
          ...(wsCtx.sessionId || args.sessionId ? { sessionId: wsCtx.sessionId || args.sessionId } : {}),
          ...(args.summary ? { summary: String(args.summary) } : {}),
          ...(args.evidence ? { evidence: String(args.evidence) } : {}),
        });
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true || d.deliveryId !== (args.deliveryId || args.id))
          return errTool(d.error || "未确认原投递的签收，请按原编号回查。", { ...d, ok: false });
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      if (op === "handoff_pack") {
        const qs = new URLSearchParams();
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        if (args.projectName) qs.set("projectName", String(args.projectName));
        if (args.focus) qs.set("focus", String(args.focus));
        if (args.maxDiffLines !== undefined) qs.set("maxDiffLines", String(args.maxDiffLines));
        const r = await dispatchInternal("GET", `/api/exoskeleton/handoff/pack${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "生成改动交接包失败", d);
        return okTool(d.copyText || JSON.stringify(d, null, 2), d);
      }
      if (op === "handoff_ready") {
        if (args.ack === true || args.action === "ack") {
          const r = await dispatchInternal("POST", "/api/exoskeleton/handoff/ack-ready", {
            handoffId: args.handoffId || args.id,
            all: args.all === true,
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "消解交接通知失败", d);
          return okTool(JSON.stringify(d, null, 2), d);
        }
        const isEmit = Boolean(args.title || (Array.isArray(args.summaryLines) && args.summaryLines.length > 0) || args.action === "emit");
        if (isEmit) {
          const r = await dispatchInternal("POST", "/api/exoskeleton/handoff/emit-ready", {
            ...args,
            ...(wsCtx.workspaceDir && !args.workspaceDir ? { workspaceDir: wsCtx.workspaceDir } : {}),
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "发送完工交接信号失败", d);
          return okTool(JSON.stringify(d, null, 2), d);
        }
        const qs = new URLSearchParams();
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        if (args.includeAcked === true) qs.set("includeAcked", "true");
        const r = await dispatchInternal("GET", `/api/exoskeleton/handoff/ready${qs.toString() ? `?${qs.toString()}` : ""}`);
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "mobile_relay") {
        if (args.commandType || args.type) {
          const r = await dispatchInternal("POST", "/api/exoskeleton/mobile/relay/dispatch", {
            deviceId: args.deviceId || "auto",
            commandType: args.commandType || args.type,
            payload: args.payload && typeof args.payload === "object" ? args.payload : (args.args && typeof args.args === "object" ? args.args : {}),
            timeoutMs: args.timeoutMs,
            waitForResult: args.waitForResult === true,
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "公网反控手机指令下发失败", d);
          return okTool(JSON.stringify(d, null, 2), d);
        }
        const r = await dispatchInternal("GET", "/api/exoskeleton/mobile/relay/status");
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "frp_status") {
        const r = await dispatchInternal("GET", "/api/exoskeleton/remote/frp/config");
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "查询公网 frp 隧道状态失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "overview") {
        const r = await dispatchInternal("GET", "/api/exoskeleton/workspaces/overview");
        return okTool(r.data?.summaryLine ? `${r.data.summaryLine}\n${JSON.stringify(r.data, null, 2)}` : JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "snooze_question") {
        const body = {
          ...args,
          ...(args.until && !args.untilIso ? { untilIso: args.until } : {}),
        };
        const r = await dispatchInternal("POST", "/api/exoskeleton/questions/snooze", body);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "设置稍后再看失败", d);
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      if (op === "policies") {
        const r = await dispatchInternal("GET", "/api/exoskeleton/policies");
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "set_policy") {
        const body = args.policy && typeof args.policy === "object" && !Array.isArray(args.policy)
          ? { ...args.policy, ...args }
          : args;
        const r = await dispatchInternal("POST", "/api/exoskeleton/policies", body);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "更新调度/边界规则失败", d);
        return okTool("已更新调度与边界规则。", d);
      }
      if (op === "check_policy") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/policies/evaluate", args);
        return okTool(r.data?.message || JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "notify_policy") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/policies/notify", args);
        return okTool(r.data?.message || JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "quiet_digest") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/policies/digest", { consume: args.consume === true });
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "handoff_status") {
        const qs=new URLSearchParams();
        for(const k of ["fromHost","fromSessionId","noteId","idempotencyKey","workspaceDir"]) {
          if (typeof args[k]==="string" && args[k]) qs.set(k,args[k]);
        }
        const r=await dispatchInternal("GET","/api/exoskeleton/bus/handoff/status?"+qs);
        const d=r.data||{};
        if(r.status>=400 || d.ok!==true || !d.noteId || (args.noteId && args.noteId!==d.noteId) ||
           (args.idempotencyKey && args.idempotencyKey!==d.idempotencyKey))
          return errTool(d.error||"未核对到发出的原便笺。未重发。",{...d,ok:false});
        return okTool(JSON.stringify(d,null,2),d);
      }
      if (op === "handoff") {
        const body = {
          ...args,
          targetWorkspaceDir: args.targetWorkspaceDir || args.workspaceDir || wsCtx.workspaceDir,
          fromHost: args.fromHost || args.actor || "mcp-http",
        };
        const r = await dispatchInternal("POST", "/api/exoskeleton/bus/handoff", body);
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true || !d.noteId) return errTool(d.error || "未确认便笺入箱，请按原号核对。", { ...d, ok:false });
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      if (op === "inbox") {
        // A session may work in several projects and have an unrelated native cwd.
        const wsRes = wsCtx.workspaceDir ? await resolveWsOrErr({ workspaceDir: wsCtx.workspaceDir }) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const qs = new URLSearchParams();
        if (wsRes.workspaceDir) qs.set("workspaceDir", wsRes.workspaceDir);
        if (wsCtx.sessionId) qs.set("sessionId", wsCtx.sessionId);
        if (args.includeAcked === true) qs.set("includeAcked", "true");
        if (args.actor || args.hostId) qs.set("hostId", args.actor || args.hostId);
        if (args.noteId) qs.set("noteId", args.noteId);
        qs.set("markRead", args.markRead === true && args.noteId ? "true" : "false");
        const r = await dispatchInternal("GET", `/api/exoskeleton/bus/inbox?${qs.toString()}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true || !Array.isArray(d.notes))
          return errTool(d.error || "无法确认交接收件箱，请回查原件。", { ...d, ok:false });
        if (args.noteId && (d.notes.length!==1 || d.notes[0]?.noteId!==args.noteId))
          return errTool("未匹配到指定便笺。请核对项目、宿主、会话及 includeAcked。", { reason:"note_mismatch" });
        return okTool(JSON.stringify(d, null, 2), { ...d, ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}) });
      }
      if (op === "ack_handoff") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/bus/handoff/ack", {
          noteId: args.noteId || args.id,
          actor: args.actor || "mcp-http",
          ...(wsCtx.workspaceDir ? { workspaceDir: wsCtx.workspaceDir } : {}),
          sessionId: wsCtx.sessionId || args.sessionId,
          reply: args.reply || args.note,
        });
        const d = r.data || {};
        if (r.status >= 400 || d.ok !== true || d.noteId !== (args.noteId || args.id) || d.deliveryStatus !== "acked")
          return errTool(d.error || "未确认签收原便笺，请回查。", { ...d, ok:false });
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      return errTool(`未知的 exo_bus 操作：${op}`);
    }
    if (name === "exo_organ") {
      if (!op) {
        return errTool(
          `exo_organ 必须显式指定 op 参数（合法值：${VALID_ORGAN_OPS.join(" | ")}），拒绝静默回落到 list`,
          { validOps: [...VALID_ORGAN_OPS] },
        );
      }
      if (op === "list") {
        const r = await readStateFor(wsCtx);
        if (!r.ok) return errTool(r.error, { reason: r.reason });
        const qs = r.workspaceDir ? `?workspaceDir=${encodeURIComponent(r.workspaceDir)}` : "";
        const partsRes = await dispatchInternal("GET", `/api/workbench-v2/parts${qs}`);
        const parts = Array.isArray(partsRes.data) ? partsRes.data : [];
        const enabledParts = parts.filter((p) => p && p.enabled !== false && p.status !== "disabled");
        const partIds = enabledParts.map((p) => p.id).filter(Boolean);
        const stateTools = Array.isArray(r.state?.tools) ? r.state.tools.map((t) => t?.name).filter(Boolean) : [];
        const orderedTools = [
          ...CORE_TOOL_PRIORITY.filter((t) => stateTools.includes(t)),
          ...stateTools.filter((t) => !CORE_TOOL_PRIORITY.includes(t)),
        ];
        const hotOrganIds = [...new Set([
          ...getHotOrganIds(),
          ...parts.filter((p) => p?.id && ["workflow-loop", "war-room", "adaptive-swarm"].includes(p.id)).map((p) => p.id),
        ])];
        const extSum = getExtensionsSummary();
        const extList = Array.isArray(extSum?.extensions) ? extSum.extensions : [];
        const builtinMaturity = Array.isArray(extSum?.builtinCapabilities) ? extSum.builtinCapabilities : [];
        const protoCount = builtinMaturity.filter((b) => b?.maturity === "prototype").length;
        const lines = [
          `工作区：${r.workspaceDir}`,
          `已挂载 ${parts.length} 个零件（启用 ${enabledParts.length} 个）：${partIds.join(", ") || "(无)"}`,
          `核心工具（via exo_organ op="call"）：${orderedTools.join(", ") || "(无)"}`,
          `扩展器官（via exo_organ op="call"）：${hotOrganIds.join(", ") || "(无)"}`,
          `开放扩展插槽已挂入：${extList.length} 项${extList.length ? `（${extList.map((e) => `${e.id}[${e.slot}]`).join(", ")}）` : "（随时可通过 register_extension 或 ~/.exoskeleton/extensions/*.json 接入任意视图/工具）"}`,
          `内置能力成熟度声明：共 ${builtinMaturity.length} 项，其中 ${protoCount} 项为可替换雏形（详见 builtinCapabilities 字段，或调用 exo_organ(op="extensions", includeBuiltin=true) 查看完整声明，欢迎用更强实现增强或替换）。`,
        ];
        return okTool(lines.join("\n"), {
          ok: true, op, workspaceDir: r.workspaceDir, total: parts.length, enabled: enabledParts.length,
          parts, coreTools: orderedTools, hotOrgans: hotOrganIds, extensions: extList, builtinCapabilities: builtinMaturity, builtinMaturity,
        });
      }
      if (op === "adapter_spec") { const spec = getAdapterSpec(); return okTool(JSON.stringify(spec, null, 2), spec); }
      if (op === "surface_state") {
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const qs = wsRes.workspaceDir ? `?workspaceDir=${encodeURIComponent(wsRes.workspaceDir)}` : "";
        const r = await dispatchInternal("GET", `/api/exoskeleton/surface/state${qs}`);
        if (r.status >= 400 || r.data?.ok === false) return errTool(r.data?.error || "读取功能面板状态失败", r.data);
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "pin") {
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const moduleId = String(args.moduleId || args.id || "").trim();
        if (!moduleId) return errTool("exo_organ(op=\"pin\") 需要提供 moduleId");
        const pinned = args.pinned !== false;
        const r = await dispatchInternal("POST", "/api/exoskeleton/surface/pin", {
          moduleId,
          pinned,
          ...(args.spaceId ? { spaceId: args.spaceId } : {}),
          ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}),
        });
        if (r.status >= 400 || r.data?.ok === false) return errTool(r.data?.error || "固定/取消固定功能模块失败", r.data);
        return okTool(JSON.stringify({ ok: true, moduleId, pinned, scopeKey: r.data?.scopeKey, assembled: r.data?.assembled }, null, 2), r.data);
      }
      if (op === "assemble") {
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const body = wsRes.workspaceDir ? { ...args, workspaceDir: wsRes.workspaceDir } : args;
        const r = await dispatchInternal("POST", "/api/exoskeleton/surface/assemble", body);
        if (r.status >= 400 || r.data?.ok === false) return errTool(r.data?.error || "更新功能面板失败", r.data);
        let latest = r.data;
        const pinSpecs = args.pin === true
          ? (Array.isArray(args.modules) ? args.modules : [])
            .map((m) => (typeof m === "string" ? m.trim() : (typeof m?.id === "string" ? m.id.trim() : "")))
            .filter(Boolean)
            .map((moduleId) => ({ moduleId, pinned: true }))
          : (Array.isArray(args.pin)
            ? args.pin.map((p) => (typeof p === "string" ? { moduleId: p.trim(), pinned: true } : p))
            : (args.pin && typeof args.pin === "object"
              ? [args.pin]
              : (typeof args.moduleId === "string" && args.moduleId.trim() && typeof args.pinned === "boolean"
                ? [{ moduleId: args.moduleId.trim(), pinned: args.pinned }]
                : [])));
        for (const p of pinSpecs) {
          if (!p || typeof p.moduleId !== "string" || !p.moduleId.trim()) continue;
          const pr = await dispatchInternal("POST", "/api/exoskeleton/surface/pin", {
            moduleId: p.moduleId.trim(),
            pinned: p.pinned !== false,
            ...(args.spaceId ? { spaceId: args.spaceId } : {}),
            ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}),
          });
          if (pr.status >= 400 || pr.data?.ok === false) return errTool(pr.data?.error || "固定功能模块失败", pr.data);
          latest = pr.data;
        }
        return okTool("已更新功能面板状态。", latest);
      }
      if (op === "review_compare") {
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const subAction = String(args.action || "").trim().toLowerCase();
        if (subAction === "resolve") {
          const compareId = String(args.compareId || args.id || "").trim();
          if (!compareId) return errTool("review_compare(action=\"resolve\") 需要提供 compareId");
          const r = await dispatchInternal("POST", `/api/exoskeleton/review-compares/${encodeURIComponent(compareId)}/resolve`, {
            choice: args.choice,
            ...(typeof args.note === "string" ? { note: args.note } : {}),
            ...(typeof args.actor === "string" ? { actor: args.actor } : {}),
            ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}),
          });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "复核定案失败", d);
          const cmp = d.compare || {};
          const receipt = {
            ok: true,
            action: "resolve",
            compareId: d.compareId || cmp.compareId || compareId,
            status: "resolved",
            resolution: d.resolution || cmp.resolution,
            hasSideBySidePreview: Boolean(cmp.hasSideBySidePreview),
            divergences: Array.isArray(cmp.conflicts) ? cmp.conflicts : [],
            pendingCount: d.pendingCount,
          };
          return okTool(JSON.stringify(receipt, null, 2), { ...d, status: "resolved", divergences: receipt.divergences });
        }
        const hasReviews = args.reviews !== undefined || args.opinions !== undefined || args.topic !== undefined || args.title !== undefined;
        if (hasReviews) {
          const r = await dispatchInternal("POST", "/api/exoskeleton/review/compare", { ...args, ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}) });
          const d = r.data || {};
          if (r.status >= 400 || d.ok === false) return errTool(d.error || "记录多方复核对照失败", d);
          const cmp = d.compare || {};
          const status = cmp.resolution?.choice
            ? "resolved"
            : (cmp.needsHumanDecision ? "needs_human_decision" : "agreed");
          const divergences = Array.isArray(cmp.conflicts) ? cmp.conflicts : [];
          const receipt = {
            ok: true,
            compareId: cmp.compareId || "",
            topic: cmp.topic || "",
            status,
            needsHumanDecision: Boolean(cmp.needsHumanDecision),
            hasSideBySidePreview: Boolean(cmp.hasSideBySidePreview),
            independentMultiModel: Boolean(cmp.independentMultiModel),
            sameModelMultiPass: Boolean(cmp.sameModelMultiPass),
            divergences,
            conflicts: divergences,
            agreements: Array.isArray(cmp.agreements) ? cmp.agreements : [],
            previewBindings: Array.isArray(cmp.previewBindings) ? cmp.previewBindings : [],
            reviews: Array.isArray(cmp.reviews) ? cmp.reviews : [],
            honestyNotice: cmp.honestyNotice || "",
          };
          return okTool(JSON.stringify(receipt, null, 2), { ...d, compareId: receipt.compareId, hasSideBySidePreview: receipt.hasSideBySidePreview, divergences, status });
        }
        const qs = wsRes.workspaceDir ? `?workspaceDir=${encodeURIComponent(wsRes.workspaceDir)}` : "";
        const r = await dispatchInternal("GET", `/api/exoskeleton/review/compare${qs}`);
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "review_dispatch") {
        const wsRes = wsCtx.workspaceDir || wsCtx.sessionId ? await resolveWsOrErr(wsCtx) : { ok: true, workspaceDir: "" };
        if (!wsRes.ok) return errTool(wsRes.error, { reason: wsRes.reason });
        const r = await dispatchInternal("POST", "/api/exoskeleton/review/dispatch", { ...args, ...(wsRes.workspaceDir ? { workspaceDir: wsRes.workspaceDir } : {}) });
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "并发多方盲审调度失败", d);
        if (d.dryRun === true) {
          return okTool(JSON.stringify(d, null, 2), d);
        }
        const cmp = d.compare || {};
        const status = cmp.resolution?.choice
          ? "resolved"
          : (cmp.needsHumanDecision ? "needs_human_decision" : "agreed");
        const divergences = Array.isArray(cmp.conflicts) ? cmp.conflicts : [];
        const receipt = {
          ok: true,
          reviewId: d.reviewId || "",
          compareId: d.compareId || cmp.compareId || "",
          status,
          needsHumanDecision: Boolean(d.needsHumanDecision),
          hasSideBySidePreview: Boolean(cmp.hasSideBySidePreview),
          independentMultiModel: Boolean(d.independentMultiModel),
          sameModelMultiPass: Boolean(d.sameModelMultiPass),
          divergences,
          honestyNotice: d.honestyNotice || cmp.honestyNotice || "",
          dispatch: d.dispatch,
        };
        return okTool(JSON.stringify(receipt, null, 2), { ...d, divergences, status });
      }
      if (op === "extensions") {
        const qs = new URLSearchParams();
        if (args.slot) qs.set("slot", String(args.slot));
        if (args.slotType) qs.set("slotType", String(args.slotType));
        if (wsCtx.workspaceDir) qs.set("workspaceDir", wsCtx.workspaceDir);
        if (args.includeBuiltin === true || args.full === true) qs.set("includeBuiltin", "1");
        if (args.includeDisabled === true || String(args.includeDisabled || "").trim() === "1") qs.set("includeDisabled", "1");
        const query = qs.toString() ? `?${qs.toString()}` : "";
        const r = await dispatchInternal("GET", `/api/exoskeleton/extensions${query}`);
        return okTool(JSON.stringify(r.data, null, 2), r.data);
      }
      if (op === "register_extension") {
        const regPayload = {
          ...args,
          ...(args.slotTypes !== undefined ? { slotTypes: args.slotTypes } : {}),
          ...(args.hostKind !== undefined ? { hostKind: args.hostKind } : {}),
          ...(args.htmlPath !== undefined ? { htmlPath: args.htmlPath } : {}),
          ...(args.healthUrl !== undefined ? { healthUrl: args.healthUrl } : {}),
          ...(args.boundWorkspaces !== undefined ? { boundWorkspaces: args.boundWorkspaces } : {}),
          ...(args.replacesDefaultView !== undefined ? { replacesDefaultView: args.replacesDefaultView } : {}),
          ...(args.whenToUse !== undefined ? { whenToUse: args.whenToUse } : {}),
          ...(args.mcpApp !== undefined ? { mcpApp: args.mcpApp } : {}),
        };
        const r = await dispatchInternal("POST", "/api/exoskeleton/extensions", regPayload);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "注册扩展失败", d);
        const msg = [d.message, d.warning ? `提示：${d.warning}` : ""].filter(Boolean).join("\n");
        return okTool(msg || JSON.stringify(d, null, 2), d);
      }
      if (op === "unregister_extension") {
        const r = await dispatchInternal("POST", "/api/exoskeleton/extensions/unregister", args);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "卸载扩展失败", d);
        return okTool(`已卸载扩展 ${d.id}。`, d);
      }
      if (op === "replace_view") {
        const replacePayload = {
          ...args,
          ...(wsCtx.workspaceDir && !args.workspaceDir ? { workspaceDir: wsCtx.workspaceDir } : {}),
        };
        const r = await dispatchInternal("POST", "/api/exoskeleton/extensions/replace-view", replacePayload);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "替换默认视图失败", d);
        return okTool(d.message || JSON.stringify(d, null, 2), d);
      }
      if (op === "extension_health") {
        const extId = String(args.id || args.extensionId || "").trim();
        const qs = new URLSearchParams();
        if (extId) qs.set("id", extId);
        const r = await dispatchInternal("GET", `/api/exoskeleton/extensions/health${qs.toString() ? `?${qs.toString()}` : ""}`);
        const d = r.data || {};
        if (r.status >= 400 || d.ok === false) return errTool(d.error || "探测扩展健康状态失败", d);
        return okTool(JSON.stringify(d, null, 2), d);
      }
      if (op === "call" && callOrgan) {
        const { bypassPolicy: _ignoredBypass, ...safeArgs } = args;
        let organArgs;
        try {
          organArgs = extractOrganArgs(safeArgs);
        } catch (e) {
          return errTool(e instanceof Error ? e.message : String(e), { reason: "arg_conflict" });
        }
        if (organArgs && typeof organArgs === "object") delete organArgs.bypassPolicy;
        const organIdLow = String(safeArgs.organId || "").trim().toLowerCase();
        const actLow = String(safeArgs.action || organArgs?.action || "").trim().toLowerCase();
        const prevOpLow = String(organArgs?.op || safeArgs.previewOp || "").trim().toLowerCase();
        const needsAutoWriteReqId =
          (organIdLow === "wb_plan" && (["cleanup_drafts", "discard_drafts", "discard_draft"].includes(actLow) || (actLow === "preview" && ["remove", "prune"].includes(prevOpLow))))
          || (organIdLow === "wb_ticket" && ["retire", "archive", "close"].includes(actLow));
        if (needsAutoWriteReqId && safeArgs.requestId === undefined && organArgs.requestId === undefined) {
          organArgs.requestId = generateWriteRequestId("exo-w");
        }
        const isSwarmWrite = organIdLow === "team-swarm" && ["reply", "send", "ai_reply", "task", "pr", "review"].includes(actLow);
        let swarmOutReqId = "";
        if (isSwarmWrite) {
          const ev = typeof (safeArgs.eventId ?? organArgs.eventId) === "string" ? String(safeArgs.eventId ?? organArgs.eventId).trim() : "";
          const rq = typeof (safeArgs.requestId ?? organArgs.requestId) === "string" ? String(safeArgs.requestId ?? organArgs.requestId).trim() : "";
          if (ev && rq && ev !== rq) {
            return errTool("参数 eventId 与兼容别名 requestId 同时传入且值不一致，请只保留一份。", { reason: "arg_conflict" });
          }
          if (ev) swarmOutReqId = ev;
          else if (rq) swarmOutReqId = rq;
          else if (safeArgs.eventId === undefined && organArgs.eventId === undefined && safeArgs.requestId === undefined && organArgs.requestId === undefined) {
            swarmOutReqId = generateWriteRequestId("swarm");
            organArgs.requestId = swarmOutReqId;
          }
        }
        const d = await callOrgan({ ...safeArgs, args: organArgs, ...wsCtx });
        if (d?.ok === false) return errTool(d.error || "扩展器官调用失败", swarmOutReqId && !d.requestId ? { ...d, requestId: swarmOutReqId } : d);
        const hitWs = String(d?.workspaceDir || d?.data?.workspaceDir || wsCtx.workspaceDir || "");
        let outObj = hitWs && d && typeof d === "object" && !d.workspaceDir ? { ...d, workspaceDir: hitWs } : d;
        if (swarmOutReqId && outObj && typeof outObj === "object" && !outObj.requestId) {
          outObj = { ...outObj, requestId: swarmOutReqId };
        }
        const bodyText = d?.reply || JSON.stringify(outObj, null, 2);
        const text = hitWs && !bodyText.includes(hitWs) ? `工作区：${hitWs}\n${bodyText}` : bodyText;
        return okTool(text, outObj);
      }
      return errTool(`未知的 exo_organ 操作：${op}（合法值：${VALID_ORGAN_OPS.join(" | ")}）`, { validOps: [...VALID_ORGAN_OPS] });
    }
    return null;
  }

  async function handleRpcMessage(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
    const { id, method, params } = msg;
    const hasId = id !== undefined && id !== null;
    if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
    if (method === "initialize") {
      const protocolVersion = typeof params?.protocolVersion === "string" && params.protocolVersion.trim() ? params.protocolVersion.trim() : "2025-03-26";
      return hasId ? { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version } } } : null;
    }
    if (method === "ping") return hasId ? { jsonrpc: "2.0", id, result: {} } : null;
    if (method === "tools/list") return hasId ? { jsonrpc: "2.0", id, result: { tools: MCP_HTTP_TOOLS } } : null;
    if (method === "tools/call") {
      const toolName = typeof params?.name === "string" ? params.name.trim() : "";
      const toolArgs = params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      if (!MCP_HTTP_TOOLS.some((t) => t.name === toolName)) return hasId ? { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${toolName}` } } : null;
      try { return hasId ? { jsonrpc: "2.0", id, result: applyStage1Guard(toolName, toolArgs, await runTool(toolName, toolArgs)) } : null; }
      catch (err) { return hasId ? { jsonrpc: "2.0", id, result: errTool(err instanceof Error ? err.message : String(err), { toolName }) } : null; }
    }
    return hasId ? { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } } : null;
  }

  const dispose = webServer.register({
    kind: "exact", path: MCP_PATH, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if (String(req.method || "GET").toUpperCase() !== "POST") {
        res.setHeader?.("allow", "POST");
        sendJson(res, 405, { ok: false, error: "Streamable-HTTP MCP 端点仅支持 POST JSON-RPC 2.0 请求" });
        return;
      }
      let payload;
      try { payload = await readJsonBody(req); } catch (err) { sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" } }); return; }
      res.setHeader?.("mcp-session-id", String(req?.headers?.["mcp-session-id"] || "").trim() || `exo-mcp-${randomUUID().slice(0, 8)}`);
      const reply = await handleRpcMessage(payload);
      if (!reply) { res.statusCode = 202; res.end(); return; }
      sendJson(res, 200, reply);
    },
  });
  return { dispose };
}
