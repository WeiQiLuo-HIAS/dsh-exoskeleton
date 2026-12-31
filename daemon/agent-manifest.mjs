/**
 * Agent Omniscience Manifest (`daemon/agent-manifest.mjs`).
 *
 * Implements the core Exoskeleton design law:
 *   "Restrained toward human attention, omniscient toward Agents."
 *
 * Single read-only, side-effect-free entry point (`GET /api/exoskeleton/agent/manifest`)
 * giving any connected AI (Antigravity, DSH, Claude Code, Codex, custom CLI/scripts)
 * complete visibility into collaboration contracts, the 4 fixed orthogonal primitives
 * with natural-language intent mappings, honest capability maturity & open extension slots,
 * live local runtime state (with per-source fault isolation), and the loopback HTTP route map.
 *
 * Pure Node ESM, zero external dependencies.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { BUILTIN_MATURITY_MANIFEST } from "./extension-slots.mjs";
import {
  buildCapabilityCatalog,
  buildCompactAgentRoutingMap,
  loadLatestCapabilityRegistry,
} from "./capability-registry.mjs";
import { listLocalSnapshots } from "./local-backup-snapshot.mjs";
import { sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import {
  ASSETS_REFRESH_ROUTE_PATH,
  ASSETS_ROUTE_PATH,
  ASSETS_VERIFY_ROUTE_PATH,
  buildCompactAssetSummary,
  readCachedCompactAssetSummary,
} from "./harness-asset-card.mjs";
import { isReviewComparePending } from "./review-dispatch.mjs";
import { filterHumanVisibleWorkspaces, isNoiseProjectLabel, resolveHumanProjectName } from "./workspace-display.mjs";

const execFileAsync = promisify(execFile);

export const AGENT_MANIFEST_PATH = "/api/exoskeleton/agent/manifest";
export const COMPACT_MANIFEST_MAX_BYTES = 6 * 1024;
export const AGENT_KIT_DOCS = Object.freeze([
  Object.freeze({ id: "agent-guide", path: "docs/AGENT_GUIDE.md", when: "首次接入机主时从真实项目起步、按真实痛点按需引导功能（不推销清单）、自主维护台账卫生，以及按需调用 2 套随包离线示范教具（/api/exoskeleton/desktop/kits）" }),
  Object.freeze({ id: "extension-kit", path: "shells/EXTENSION_KIT.md", when: "挂入第三方扩展、替代默认视图或编写风格一致的单文件微扩展" }),
  Object.freeze({ id: "academic-writing-kit", path: "shells/ACADEMIC_WRITING_KIT.md", when: "论文、中期报告与答辩讲稿离线去 AI 味" }),
  Object.freeze({ id: "workflow-kit", path: "shells/WORKFLOW_KIT.md", when: "多轮调参、改稿留底与每轮备份循环工作流" }),
  Object.freeze({ id: "blueprint-kit", path: "shells/BLUEPRINT_KIT.md", when: "活蓝图、草稿本分离与双模型异构盲审拍板" }),
  Object.freeze({ id: "adapter-kit", path: "shells/ADAPTER_KIT.md", when: "接入桌面 AI 宿主或本机浏览器网页 AI 桥接" }),
  Object.freeze({ id: "remote-relay-kit", path: "shells/REMOTE_RELAY_KIT.md", when: "手机 ShellMind 扫码联动、USB 副屏与公网加密中转" }),
  Object.freeze({ id: "ecosystem-reuse-kit", path: "shells/ECOSYSTEM_REUSE_KIT.md", when: "原样复用本机已装专业生态（如 ChemSmith）而非重造轮子" }),
  Object.freeze({ id: "concurrency-kit", path: "shells/CONCURRENCY_KIT.md", when: "多 Agent / 多子体高并发前查看本机实时算力、各家子体实况与自主调度思路" }),
]);
const DEFAULT_SOURCE_TIMEOUT_MS = 3500;
const DEFAULT_GIT_TIMEOUT_MS = 2500;
const VALID_SLOTS = Object.freeze(["view", "organ", "tool", "panel_widget"]);
const VALID_MATURITY = new Set(["verified_production", "prototype", "external_plugin"]);

const clean = (v, max = 300) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const normPathKey = (p) => {
  const s = typeof p === "string" ? p.trim() : "";
  if (!s) return "";
  const r = resolve(s).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? r.toLowerCase() : r;
};

async function runWithTimeout(fn, timeoutMs, label) {
  let timer = null;
  try {
    const task = Promise.resolve().then(() => fn());
    const bounded = new Promise((resolveRun, rejectRun) => {
      timer = setTimeout(() => rejectRun(new Error(`${label} 查询超时（>${timeoutMs}ms）`)), Math.max(50, timeoutMs));
      timer.unref?.();
      task.then(resolveRun, rejectRun);
    });
    const value = await bounded;
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const AGENT_DESIGN_CONTRACT = Object.freeze({
  schemaVersion: 1,
  manifestVersion: "1.0",
  coreLaw: "对人类注意力保持克制，对 Agent 必须保持全知",
  humanAttentionDiscipline: Object.freeze({
    summary: "无真实卡点时不弹窗、不占首屏（0 像素静默）；日常进展与无分歧复核静默交付给 Agent，仅在存在真实人类决策点时温和呈递。",
    rules: Object.freeze([
      "无未暂收待拍板问题、无核心记忆审批、无真实复核分歧、无未签收交接便笺、且未到专注时段汇总时，不打扰人类首屏。",
      "多方独立盲审全部一致时保持 needsHumanDecision=false；仅出现真实分歧或有效评审不足时并列呈递证据由人定案，绝不以多数投票代人拍板。",
      "专注时段（quietWindow）内将非阻断提醒暂存至汇总队列，后台工作继续推进，仅放行明确列入直通白名单的紧急故障。",
      "「稍后再看（snooze_question）」仅折叠展示，不改变项目优先级、也不自动关闭待决事项。",
      "多工作区严格按单项目隔离，绝不跨项目合并授权或静默回退到错误目录。",
      "台账卫生由负责对应项目的 Agent 自治：任务面板、待定草稿与效果预览仅用于人机对齐，绝不堆积成机主工作量；已在单聊/群聊解决或换方案的旧工单、旧草稿与冗余预览，由负责 Agent 主动调用 wb_ticket(retire)、wb_plan(cleanup_drafts) 与 wb_plan(preview op=remove|prune) 清理。",
      "初次接触机主时直接从真实项目起步，绝不背功能清单；仅当机主遇到具体痛点（含中文论文去 AI 味、音场调校 2 套内置示范教具）时再自然递出对应能力。",
    ]),
  }),
  agentOmniscienceDiscipline: Object.freeze({
    summary: "通过单一只读清单完整暴露协作契约、4 颗固定正交原语及自然语言意图映射、诚实能力成熟度、已挂入第三方扩展、本机实时状态与回环 HTTP 路由，让任意接入的 AI 无需猜接口。",
    entryPoints: Object.freeze({
      http: `GET ${AGENT_MANIFEST_PATH}`,
      mcp: 'exo_bus(op="manifest")',
    }),
  }),
  noModelWheelchair: Object.freeze({
    principle: "不做模型轮椅：给小模型脚手架，给大模型工具",
    summary: "外骨骼提供客观现场、物理隔离、真实性门禁与正交原语，不写死僵化脚本或把强模型关进窄模板；弱模型可借助 liveCues、recall_recipe 与内置教具稳步推进，强模型可自由组合 4 颗原语、跨宿主借模型与热插拔第三方器官。",
  }),
  truthfulnessRedLines: Object.freeze([
    "禁止开发者/交付者自签验收 pass（wb_review 物理拦截同 actor 自审）。",
    "禁止假绿灯与无落地成品宣称交付（wb_submit 校验文件可达性，accepted_only 停留在进行中）。",
    "禁止同模型跑多次冒充多模型独立盲审（review_dispatch / review_compare 物理检测 sameModelMultiPass 并如实标注）。",
    "禁止越过人类手改覆盖成品（修改或复核关键成品前须走 artifact_track / artifact_check SHA-256 守卫）。",
    "禁止违背用户资源与外发边界（调用付费服务、外发资料或替换指定模型前须经 check_policy 校验）。",
    "禁止把单次任务事实混入长期偏好（长期偏好存 save_preference，单次事实隔离存 save_ephemeral，复用先跑 recall_recipe）。",
  ]),
  openEcosystemContract: Object.freeze({
    summary: "内置能力诚实区分 verified_production 与 prototype；所有 prototype 均为可替换雏形，随时欢迎通过 register_extension 或 ~/.exoskeleton/extensions/*.json 热插拔更强的本地回环视图、工具或器官。",
    loopbackOnlySecurity: "第三方扩展视图 URL 与 RPC endpoint 仅允许本机回环地址（127.0.0.1 / localhost / ::1），且敏感凭证永不落盘或暴露于只读清单。",
  }),
});

export const AGENT_PRIMITIVES_CATALOG = Object.freeze({
  count: 4,
  orthogonalPrinciples: "外骨骼向所有 AI 宿主仅暴露 4 颗固定正交原语，通过 op 字段覆盖全部日常与极限工况，避免工具列表膨胀。",
  tools: Object.freeze({
    exo_memory: Object.freeze({
      role: "本机三轨无向量纯文本记忆、长期偏好/单次事实分层与上下文减脂",
      ops: Object.freeze([
        {
          op: "search",
          summary: "关键词与词法检索本机记忆库，支持 blindReview 盲审白名单隔离。",
          userIntents: ["查一下我之前记过的笔记/经验", "翻翻历史里关于 XX 的记录", "盲审模式下只查白名单资料"],
          keyArgs: ["query", "queries", "domain", "blindReview", "whitelist", "topK"],
          httpRoute: "POST /api/exoskeleton/memory/search",
        },
        {
          op: "probe",
          summary: "严格只读的隔离历史钻取，按时间段/项目/领域深挖历史而不污染当前摘要。",
          userIntents: ["深挖一下上个月在 XX 项目踩过的坑", "只读翻查某段时间的操作记录"],
          keyArgs: ["query", "since", "until", "project", "domain", "maxHits"],
          httpRoute: "POST /api/exoskeleton/memory/probe",
        },
        {
          op: "read",
          summary: "按行区间精读指定记忆文档或 Stage-1 外化的大输出 blob。",
          userIntents: ["精读某篇记忆卡片的第 X 到 Y 行", "展开刚才被折叠外化的长日志"],
          keyArgs: ["path", "lineStart", "lineEnd", "maxChars"],
          httpRoute: "POST /api/exoskeleton/memory/read",
        },
        {
          op: "tree",
          summary: "列出本机记忆库目录树与领域结构。",
          userIntents: ["看看我记忆库里都分了哪些主题", "列出全部记忆卡片目录"],
          keyArgs: ["domain", "query", "includeArchive", "includeTape"],
          httpRoute: "GET /api/exoskeleton/memory/tree",
        },
        {
          op: "propose",
          summary: "提交记忆新增或修订提案（核心规范区自动进入人类审批门禁；兼容快捷别名 save）。",
          userIntents: ["把刚才确认的结论沉淀进我的记忆", "更新某张记忆卡片的内容"],
          keyArgs: ["path", "content", "mode", "reason"],
          httpRoute: "POST /api/exoskeleton/memory/propose",
        },
        {
          op: "save",
          summary: "快捷保存记忆文档（path + content）或追加事件记录到记忆胶带（topic + summary）。",
          userIntents: ["快速保存一段笔记到指定记忆路径", "快速记录一条主题事件到记忆胶带"],
          keyArgs: ["path", "content", "topic", "summary", "domain"],
          httpRoute: "POST /api/exoskeleton/memory/propose",
        },
        {
          op: "mark_stale",
          summary: "将过时记忆卡片标记归档，受人类确认保护。",
          userIntents: ["这条旧规则作废了，帮我标过时归档"],
          keyArgs: ["path", "reason", "supersededBy", "confirmed"],
          httpRoute: "POST /api/exoskeleton/memory/mark-stale",
        },
        {
          op: "save_preference",
          summary: "保存长期可继承的个人偏好/写作风格/协作习惯（与单次任务事实物理隔离）。",
          userIntents: ["记住我以后写论文都不要用感叹号", "以后默认按这个格式输出"],
          keyArgs: ["title", "rule", "rules", "appliesTo", "project"],
          httpRoute: "POST /api/exoskeleton/memory/preferences",
        },
        {
          op: "list_preferences",
          summary: "列出当前生效的长期偏好清单，供用户随时检查与审计。",
          userIntents: ["你都记住了我哪些长期习惯", "列一下现在生效的偏好"],
          keyArgs: ["includeInactive"],
          httpRoute: "GET /api/exoskeleton/memory/preferences",
        },
        {
          op: "revoke_preference",
          summary: "撤回或作废指定长期偏好，立即停止继承。",
          userIntents: ["取消之前那个习惯设置", "别再按旧偏好执行了"],
          keyArgs: ["id", "preferenceId"],
          httpRoute: "POST /api/exoskeleton/memory/preferences",
        },
        {
          op: "save_ephemeral",
          summary: "将仅适用于本次任务的临时事实（报价、临时日期、一次性素材等）隔离记录到胶带，严禁混入长期偏好。",
          userIntents: ["记下这次活动的临时截止时间和预算（仅本次有效）"],
          keyArgs: ["project", "taskId", "facts"],
          httpRoute: "POST /api/exoskeleton/memory/ephemeral",
        },
        {
          op: "recall_recipe",
          summary: "安全召回某类任务的长期偏好，并显式列出必须向用户重新核对的单次事实清单，避免拿旧数据套新任务。",
          userIntents: ["照上次的来", "按上次那套做法办，但这次换成新主题", "复用之前流程做一版新的"],
          keyArgs: ["query", "project", "domain"],
          httpRoute: "POST /api/exoskeleton/memory/recall-recipe",
        },
        {
          op: "sync",
          summary: "查询、配置、执行或恢复纯文本记忆的跨机同步。",
          userIntents: ["看看记忆同步状态", "把我的记忆备份同步到同步目录或 Git"],
          keyArgs: ["syncAction", "syncMode", "targetDir", "remoteUrl"],
          httpRoute: "GET|POST /api/exoskeleton/memory/sync",
        },
        {
          op: "hygiene",
          summary: "执行 4 阶确定性上下文减脂，外化超长输出并压缩旧工具回执以节省上下文窗口。",
          userIntents: ["对话太长了，帮我减脂瘦身一下上下文"],
          keyArgs: ["messages", "keepRecentTurns", "invariants"],
          httpRoute: "POST /api/exoskeleton/memory/hygiene",
        },
        {
          op: "handoff",
          summary: "生成洁净切窗交接包（目标、不变量、已确认事实、下一步与胶带锚点），方便开新对话零损耗接续。",
          userIntents: ["准备开新窗口继续，帮我打一份洁净交接包"],
          keyArgs: ["goal", "invariants", "confirmedFacts", "nextActions"],
          httpRoute: "POST /api/exoskeleton/memory/handoff",
        },
        {
          op: "catalog",
          summary: "读取本机纯文本记忆、情景卡、角色偏好与外部只读知识源的统一索引目录。",
          userIntents: ["列出本机所有知识库、情景卡与记忆目录"],
          keyArgs: ["sourceId", "mountId", "origin", "workspaceDir"],
          httpRoute: "GET /api/exoskeleton/memory/catalog",
        },
        {
          op: "sources",
          summary: "列出、登记或移除外部只读本地知识库与知识源目录。",
          userIntents: ["看看接入了哪些外部只读知识库", "管理本地知识源"],
          keyArgs: ["sourceId", "mountId", "origin", "workspaceDir"],
          httpRoute: "GET|POST /api/exoskeleton/memory/sources",
        },
      ]),
    }),
    exo_exec: Object.freeze({
      role: "工作区状态查询、单项目现场恢复、手机伴侣联动、成品预览管理与人类手改防覆盖守卫",
      ops: Object.freeze([
        {
          op: "state",
          summary: "读取指定工作区的实时状态（蓝图、工单、预览、待拍板与 liveCues 行动线索）。",
          userIntents: ["看看当前项目做到哪了", "查一下这个工作区有哪些待处理事项"],
          keyArgs: ["workspaceDir", "sessionId"],
          httpRoute: "GET /api/workbench-v2/state",
        },
        {
          op: "project_resume",
          summary: "单项目现场一键恢复：汇总目标、上次人类拍板、待决问题、已验收成品、未签收便笺，严格单项目零串台。",
          userIntents: ["回到上次那个项目", "我们回到外骨骼继续", "把 XX 项目的上下文现场捡起来"],
          keyArgs: ["workspaceDir"],
          httpRoute: "GET /api/exoskeleton/project/resume",
        },
        {
          op: "mobile_status",
          summary: "查询手机伴侣 ShellMind 在线状态、远端加密隧道、已连接桌面宿主与待审批项。",
          userIntents: ["手机连上了吗", "看看 ShellMind 伴侣现在在不在线"],
          keyArgs: [],
          httpRoute: "GET /api/exoskeleton/mobile/status",
        },
        {
          op: "mobile_pair",
          summary: "生成 6 位连接码与 exo://pair 加密配对链接供手机扫码直连。",
          userIntents: ["给我手机配对码", "我要把手机 ShellMind 连到电脑"],
          keyArgs: [],
          httpRoute: "GET /api/workbench-v2/mobile/pair-uri",
        },
        {
          op: "mobile",
          summary: "通过内核 wb_mobile 后台安全操控已配对手机（查软件、读文字、记取件码、比价等）。",
          userIntents: ["让手机后台帮我查一下取件码/比个价", "在手机上读一下刚收到的文字"],
          keyArgs: ["mobileOp", "app", "query", "workspaceDir"],
          httpRoute: "POST /api/workbench-v2/tool",
        },
        {
          op: "usb_ignite",
          summary: "免 Wi-Fi 经电脑 USB ADB 一键点亮手机后台副屏（先开启 tcpip 5555 再 setsid 拉起副屏服务，拔线后纯 4G 仍可持续使用）。",
          userIntents: ["手机没连 Wi-Fi 只插了数据线，帮我激活手机后台副屏", "通过电脑 USB 启动 ShellMind 后台副屏"],
          keyArgs: ["serial", "enableTcpip5555"],
          httpRoute: "POST /api/exoskeleton/mobile/usb-ignite",
        },
        {
          op: "list_files",
          summary: "列出电脑允许目录（当前项目、桌面、下载、文档及自定义目录）中近期生成的图片、PDF、文档与表格，供手机远程查看或下载。",
          userIntents: ["列出电脑里最近的文件给手机看", "查一下可以同步给手机查看的近期图片、PDF和文档"],
          keyArgs: ["limit", "kind"],
          httpRoute: "GET /api/exoskeleton/mobile/files/recent",
        },
        {
          op: "preview",
          summary: "列出、登记、切换、验收、移除(remove)或按策略精简(prune)工作区的多类型成品预览版本（网页、图集、表格、Markdown），支持直传 html/content 1 步落盘、同名防重且移除/精简绝不删除磁盘源文件。",
          userIntents: ["把刚做好的成品放进预览画板", "把这段 HTML 直接放进沙盘预览", "精简历史冗余预览版本", "看看目前有哪几个预览版本"],
          keyArgs: ["previewOp", "filePath", "html", "content", "autoSwitch", "versionId", "versionIds", "keepVersionIds", "keepLatest", "dedupeByLabel", "includeApproved", "replaceSameLabel", "reason", "label", "kind", "workspaceDir"],
          httpRoute: "POST /api/workbench-v2/tool",
        },
        {
          op: "undo",
          summary: "查看可撤回列表、改前拍下本地轻量备份快照，或一键无损撤回改动（免 Git 普通文件夹与 Git 仓库均支持）。",
          userIntents: ["改乱了，一键撤回刚才的改动", "改普通文件夹前先拍一份备份快照", "看看有哪些可撤回的快照或提交"],
          keyArgs: ["undoOp", "filePath", "snapshotId", "note", "workspaceDir"],
          httpRoute: "GET /api/exoskeleton/undo/list | POST /api/exoskeleton/undo/snapshot | POST /api/exoskeleton/undo/revert",
        },
        {
          op: "artifact_track",
          summary: "登记关键成品文件的 SHA-256 指纹与版本基线，建立人类手改防覆盖监测。",
          userIntents: ["帮我盯住这份成品文件，后面有人手改过要提醒"],
          keyArgs: ["workspaceDir", "filePath", "label", "actor"],
          httpRoute: "POST /api/exoskeleton/artifact/track",
        },
        {
          op: "artifact_check",
          summary: "在写入前显式核对文件版本和 SHA-256。发现外部变动会返回 overwriteBlocked，调用者必须停止写入并回读。工具不会拦截其他程序写文件。",
          userIntents: ["我刚手动改过这版稿子，别让后台任务覆盖掉", "写之前先核对成品有没有被人改过"],
          keyArgs: ["workspaceDir", "filePath", "expectedVersion", "expectedSha256"],
          httpRoute: "POST /api/exoskeleton/artifact/check",
        },
        {
          op: "artifact_write",
          summary: "仅保存已登记的普通 UTF-8 文件，提交时再核对版本与摘要。出现冲突请先回读、比对并合并。",
          userIntents: ["在不覆盖我手改的前提下保存新版"],
          keyArgs: ["workspaceDir", "filePath", "expectedVersion", "expectedSha256", "content", "requestId"],
          httpRoute: "POST /api/exoskeleton/artifact/write",
        },
      ]),
    }),
    exo_bus: Object.freeze({
      role: "全知自描述目录、跨宿主借力与借模型、全机在线会话中继、跨工作区按需汇总、策略与专注边界、非侵入交接邮筒",
      ops: Object.freeze([
        {
          op: "manifest",
          summary: "一键拉取本「Agent 全知自描述目录」，获取协作契约、全量原语意图映射、能力成熟度、扩展插槽与本机实时状态。",
          userIntents: ["外骨骼现在有哪些能力", "看看本机此刻所有宿主/工作区/策略/撤回状态"],
          keyArgs: ["workspaceDir"],
          httpRoute: `GET ${AGENT_MANIFEST_PATH}`,
        },
        {
          op: "status",
          summary: "查询独立中枢健康状态、端口、在线宿主与核心能力清单。",
          userIntents: ["外骨骼中枢正常跑着吗"],
          keyArgs: [],
          httpRoute: "GET /health",
        },
        {
          op: "capabilities",
          summary: "列出已连接桌面宿主申报的能力及当前生效能力并集。",
          userIntents: ["现在连上的宿主各自支持哪些能力"],
          keyArgs: [],
          httpRoute: "GET /api/workbench-v2/capabilities",
        },
        {
          op: "directory",
          summary: "查询全机可借能力目录（backbone + 在线宿主 RPC/command 能力 + 生态复用指南）。",
          userIntents: ["本机有哪些现成能力可以直接借用"],
          keyArgs: [],
          httpRoute: "GET /api/workbench-v2/capabilities/directory",
        },
        {
          op: "borrow",
          summary: "跨宿主借力：按 capability 或 targetHostId 向其他在线宿主或本地 RPC 薄桥委托任务。",
          userIntents: ["借另一款在线宿主操控桌面软件或执行专项任务", "把这个子任务委派给当前在线的其他 AI 软件"],
          keyArgs: ["capability", "targetHostId", "task", "action", "args", "dryRun", "idempotent"],
          httpRoute: "POST /api/workbench-v2/bus/borrow",
        },
        {
          op: "assets",
          summary: "查询或刷新本机已装 AI 软件、项目目录与可用插件资产盘点卡（默认紧凑模式，传 refresh=true 触发实时重扫）。",
          userIntents: ["看看本机装了哪些 AI 软件和插件资产", "刷新一下本机软件与项目盘点卡"],
          keyArgs: ["refresh", "full"],
          httpRoute: "GET /api/exoskeleton/assets | POST /api/exoskeleton/assets/refresh",
        },
        {
          op: "sessions",
          summary: "列出全机各在线 AI 宿主及第三方桥接的真实会话与可借模型列表（支持 query/keyword 按标题/ID/项目名即时筛选与 limit 条数限制，默认紧凑输出 <4KB，优先用 query 找目标而非 full=true）。",
          userIntents: ["看看其他 AI 软件里都开着哪些会话", "按关键词快速找到某个本机会话准备传话", "查一下本机其他在线软件现在能借哪些模型"],
          keyArgs: ["hostId", "workspaceDir", "query", "keyword", "limit", "full"],
          httpRoute: "GET /api/exoskeleton/sessions",
        },
        {
          op: "send_session",
          summary: "按用户授权向指定宿主会话发信（若只传唯一 targetSessionId 可自动匹配对应 targetHostId）。反重力原会话默认仅留信，经授权直接唤醒传 wake=existing 并附 UUID 与稳定 idempotencyKey。排队、命令受理和已读分别核对。",
          userIntents: ["借另一款在线软件里的指定模型跑一段分析", "给另一个正在跑的 AI 软件窗口带句话"],
          keyArgs: ["targetHostId", "targetSessionId", "mode", "model", "provider", "message", "waitForReply", "workspaceDir", "idempotencyKey", "wake"],
          httpRoute: "POST /api/exoskeleton/sessions/send",
        },
        {
          op: "session_status",
          summary: "查询跨会话投递回执状态或目标会话的最新运行状态与摘要。",
          userIntents: ["刚才发给另一个软件的任务跑完了吗"],
          keyArgs: ["deliveryId", "conversationId", "hostId"],
          httpRoute: "GET /api/exoskeleton/sessions/status",
        },
        {
          op: "read_delivery",
          summary: "按投递号读完整原件及签收状态，或按宿主查看最近的收发指针。限定本项目原会话未读请用 project-team 的 status 和 inbox。",
          userIntents: ["把刚才跨软件投递的完整长消息读出来", "查一下发给我的跨软件投递里有哪些未签收"],
          keyArgs: ["deliveryId", "forHost"],
          httpRoute: "GET /api/exoskeleton/sessions/delivery",
        },
        {
          op: "ack_delivery",
          summary: "向跨软件投递提交显式签收证据（acknowledged / in_progress / done），区分已传输与真已读。",
          userIntents: ["确认签收刚才收到的跨软件交接投递并写明处理结论"],
          keyArgs: ["deliveryId", "status", "actor", "sessionId", "workspaceDir", "summary", "evidence", "messageSha256"],
          httpRoute: "POST /api/exoskeleton/sessions/ack",
        },
        {
          op: "handoff_pack",
          summary: "一键生成指定工作区去噪、敏感信息脱敏、可直接粘给外部 AI 查 bug 或复核的改动交接包（copyText）。",
          userIntents: ["打包一份干净的改动说明和精简 diff 给外部 AI 查 bug", "生成当前项目可复制的交接包"],
          keyArgs: ["workspaceDir", "focus", "maxDiffLines"],
          httpRoute: "GET /api/exoskeleton/handoff/pack",
        },
        {
          op: "handoff_ready",
          summary: "大阶段完工时向桌面递卡浮岛与手机推送一条高价值完工交接信号，或查询/消解待交接项。",
          userIntents: ["这批改动都跑通了，发一张完工交接卡提醒人类复制给外部 AI", "看看还有哪些未消解的完工交接项"],
          keyArgs: ["workspaceDir", "title", "summaryLines", "changedFilesCount", "testSummary", "ack", "handoffId"],
          httpRoute: "POST /api/exoskeleton/handoff/emit-ready | GET /api/exoskeleton/handoff/ready",
        },
        {
          op: "mobile_relay",
          summary: "经公网 E2EE 双向加密通道查询在线手机状态，或向 4G/5G 下的已配对手机实时下发反控指令并等待回执。",
          userIntents: ["通过公网加密中转向手机下发一次 OCR 或后台查询指令", "看看手机当前有没有连上公网加密中转"],
          keyArgs: ["deviceId", "commandType", "payload", "waitForResult", "timeoutMs"],
          httpRoute: "GET /api/exoskeleton/mobile/relay/status | POST /api/exoskeleton/mobile/relay/dispatch",
        },
        {
          op: "frp_status",
          summary: "只读查询自建公网加密中转隧道的脱敏配置、客户端运行状态、受限门卫端口与最近探活结果（零密钥明文泄露）。",
          userIntents: ["查一下公网 frp 中转隧道现在通不通", "看看本机 frpc 运行状态和公网地址"],
          keyArgs: [],
          httpRoute: "GET /api/exoskeleton/remote/frp/config",
        },
        {
          op: "overview",
          summary: "按需读取全机全部工作区的客观状态快照（待拍板、已验收、自动返工、暂存提醒），严格保留单项目独立授权边界。",
          userIntents: ["帮我汇总几个项目的最新进度和卡点", "在截止时间前汇总手头各项目状态"],
          keyArgs: [],
          httpRoute: "GET /api/exoskeleton/workspaces/overview",
        },
        {
          op: "snooze_question",
          summary: "将某条待拍板事项标记为「稍后再看」或恢复提醒（不改优先级、不关闭待决项）。",
          userIntents: ["这个待决定我晚点再看，先收起来", "把之前延后的待拍板重新提醒我"],
          keyArgs: ["questionId", "snoozed", "untilIso"],
          httpRoute: "POST /api/exoskeleton/questions/snooze",
        },
        {
          op: "policies",
          summary: "读取当前全部调度规则、专注时段设置及费用/外发边界。",
          userIntents: ["我现在设了哪些边界规则和免打扰时段"],
          keyArgs: [],
          httpRoute: "GET /api/exoskeleton/policies",
        },
        {
          op: "set_policy",
          summary: "新增/修改/撤回调度规则、开启或关闭专注免打扰时段、设置「不额外花钱」与外发确认边界。",
          userIntents: ["别额外花钱", "开两小时免打扰专注时段", "这个项目跑完先停下等我确认", "撤回刚才那条调度规则"],
          keyArgs: ["action", "rule", "ruleId", "quietWindow", "resourceBounds"],
          httpRoute: "POST /api/exoskeleton/policies",
        },
        {
          op: "check_policy",
          summary: "执行付费调用、外发本地资料或替换指定模型前，先按用户策略边界做合规评估。",
          userIntents: ["调用这个外部付费模型前先检查一下允不允许"],
          keyArgs: ["project", "extraCost", "priceUnknown", "isExternalShare", "provider", "model", "modelUnavailable", "fallbackModel"],
          httpRoute: "POST /api/exoskeleton/policies/evaluate",
        },
        {
          op: "notify_policy",
          summary: "提交提醒前经由专注时段路由判断：免打扰期内收进汇总队列、紧急异常直通。",
          userIntents: ["看看这条提醒现在该立刻弹窗还是放进免打扰汇总"],
          keyArgs: ["project", "kind", "title", "summary", "questionId"],
          httpRoute: "POST /api/exoskeleton/policies/notify",
        },
        {
          op: "quiet_digest",
          summary: "查看或消费专注时段期间按项目独立保留的暂存提醒汇总。",
          userIntents: ["专注时段结束了，把刚才攒的提醒按项目报给我"],
          keyArgs: ["consume"],
          httpRoute: "POST /api/exoskeleton/policies/digest",
        },
        {
          op: "sync",
          summary: "向指定工作区共享时间线写入协作广播、进展里程碑或待决事件。",
          userIntents: ["把这件事同步到项目共享时间线里"],
          keyArgs: ["topic", "message", "to", "ticketId", "needDecision", "options", "workspaceDir"],
          httpRoute: "POST /api/workbench-v2/tool",
        },
        {
          op: "timeline",
          summary: "读取指定工作区最近的共享时间线、待拍板清单与实时线索。",
          userIntents: ["看看这个项目最近发生了哪些协作事件"],
          keyArgs: ["workspaceDir", "sessionId"],
          httpRoute: "GET /api/workbench-v2/state",
        },
        {
          op: "handoff",
          summary: "跨工作区/跨会话投递非侵入式交接便笺，绝不触碰对方正在编辑的任何文件，支持幂等与 4 态回执。",
          userIntents: ["给另一个项目的窗口留个便笺提醒，别动它的文件"],
          keyArgs: ["targetWorkspaceDir", "targetSessionId", "title", "message", "attachments", "idempotencyKey"],
          httpRoute: "POST /api/exoskeleton/bus/handoff",
        },
        {
          op: "handoff_status",
          summary: "发件人按 noteId 或 idempotencyKey 只读核对跨会话交接便笺的投递与签收状态（绝不重发）。",
          userIntents: ["查一下刚才发出的交接便笺对方有没有签收", "按 noteId 只读核对交接便笺回执"],
          keyArgs: ["noteId", "idempotencyKey", "fromHost", "fromSessionId", "workspaceDir"],
          httpRoute: "GET /api/exoskeleton/bus/handoff/status",
        },
        {
          op: "inbox",
          summary: "查看目标工作区或会话收到的未签收/历史交接便笺。",
          userIntents: ["查一下别的窗口有没有给我留交接便笺"],
          keyArgs: ["workspaceDir", "sessionId", "includeAcked", "markRead"],
          httpRoute: "GET /api/exoskeleton/bus/inbox",
        },
        {
          op: "ack_handoff",
          summary: "签收已处理的交接便笺并可附带简短回复。",
          userIntents: ["这张交接便笺我收到了，帮我签收掉"],
          keyArgs: ["noteId", "reply", "actor", "workspaceDir", "sessionId"],
          httpRoute: "POST /api/exoskeleton/bus/handoff/ack",
        },
      ]),
    }),
    exo_organ: Object.freeze({
      role: "内核协作工具、热插拔器官、按需界面装配、异构并发盲审与分歧对照、万能热插拔扩展插槽",
      ops: Object.freeze([
        {
          op: "list",
          summary: "列出已挂载零件、核心工具、热插拔器官、已注册第三方扩展与内置诚实成熟度清单。",
          userIntents: ["列一下外骨骼装了哪些零件、工具和第三方扩展"],
          keyArgs: ["workspaceDir"],
          httpRoute: "GET /api/workbench-v2/parts",
        },
        {
          op: "call",
          summary: "跨端接班用 project-team，先 discover 查项目，再指定 workspaceDir 调 resume。也可调用内核工具（wb_plan/wb_ticket/wb_submit/wb_review/wb_sync/wb_surface）、热插拔器官（workflow-loop/war-room/adaptive-swarm）或第三方 organ/tool 扩展。",
          userIntents: ["建一张工单/走蓝图草稿/发起独立验收", "跑一个带自动备份回滚的循环工作流", "调用我刚装的第三方本地工具扩展"],
          keyArgs: ["organId", "action", "args", "workspaceDir", "idempotent"],
          httpRoute: "POST /api/exoskeleton/organ/call",
        },
        {
          op: "adapter_spec",
          summary: "获取面向第三方 Harness Agent 的 4 焊点自适配规范与端点说明。",
          userIntents: ["怎么把另一个 AI 软件接入外骨骼"],
          keyArgs: [],
          httpRoute: "GET /api/workbench-v2/adapter-spec",
        },
        {
          op: "assemble",
          summary: "按需展开/收起界面模块（glass/mobile/memory/preview/undo/fleet/blueprint/decision/rooms/assets）或增量更新任务进度与情景卡片（不传 modules 保留已展开模块，支持 stepUpdate 或仅传 lastActionSummary）。",
          userIntents: ["把项目方案、预览或方案对比展开给我看一下", "增量更新某一步的任务进度", "收起不需要的面板"],
          keyArgs: ["modules", "dismiss", "taskGlass", "stepUpdate", "lastActionSummary", "customCards", "dismissCards", "workspaceDir"],
          httpRoute: "POST /api/exoskeleton/surface/assemble",
        },
        {
          op: "surface_state",
          summary: "查询当前已装配的界面模块、置顶模块、情景卡片与任务进度状态。",
          userIntents: ["看看外骨骼面板上现在正展示着什么"],
          keyArgs: ["workspaceDir"],
          httpRoute: "GET /api/exoskeleton/surface/state",
        },
        {
          op: "pin",
          summary: "固定或取消固定指定界面模块到当前空间桌面，避免被自动收起。",
          userIntents: ["把这个功能面板钉在桌面上", "取消固定这个面板"],
          keyArgs: ["moduleId", "pinned", "workspaceDir"],
          httpRoute: "POST /api/exoskeleton/surface/pin",
        },
        {
          op: "review_dispatch",
          summary: "真并发、物理隔离地向多个异构宿主/模型或外部评审器官发起盲审（支持 dryRun=true 零外发安全预检），单路超时容错并自动喂入反回音壁比对器。",
          userIntents: ["找两个不同模型盲审这份方案", "并发请两个独立模型交叉检查代码有没有漏洞"],
          keyArgs: ["topic", "prompt", "content", "artifactPaths", "targets", "dryRun", "timeoutMs", "workspaceDir"],
          httpRoute: "POST /api/exoskeleton/review/dispatch",
        },
        {
          op: "review_compare",
          summary: "记录、查询或定案（action=resolve）多方独立复核分歧对照，自动检测同模型演双簧并支持顶层 previewBindings 并排预览，绝不投票代人定案。",
          userIntents: ["对照一下两个模型的审阅分歧", "查一下这个项目最近的独立复核记录", "给这次双模型分歧定案归档"],
          keyArgs: ["topic", "reviews", "previewBindings", "action", "compareId", "choice", "note", "workspaceDir"],
          httpRoute: "GET|POST /api/exoskeleton/review/compare",
        },
        {
          op: "extensions",
          summary: "列出所有已注册的开放插槽扩展（stage_tab / side_widget / ai_tool 及旧 slot）及内置成熟度对照。",
          userIntents: ["看看我都装了哪些第三方扩展面板或工具"],
          keyArgs: ["slot", "slotType", "includeDisabled", "workspaceDir"],
          httpRoute: "GET /api/exoskeleton/extensions",
        },
        {
          op: "register_extension",
          summary: "热插拔或落盘注册第三方本地回环扩展（支持替换 blueprint / preview / progress / vault / memory 默认视图）。",
          userIntents: ["装我朋友的项目或文件管理软件", "挂一个自定义的本地视图或 RPC 工具"],
          keyArgs: ["id", "name", "slot", "slotTypes", "hostKind", "url", "endpoint", "healthUrl", "htmlPath", "boundWorkspaces", "replacesDefaultView", "whenToUse", "capabilities", "persist"],
          httpRoute: "POST /api/exoskeleton/extensions",
        },
        {
          op: "replace_view",
          summary: "将 blueprint / preview / progress / vault / memory 默认视图切换为已挂载扩展，或随时一键切回外骨骼内置视图。",
          userIntents: ["把历史版本与文件页换成第三方文件管理软件", "切回外骨骼默认视图"],
          keyArgs: ["view", "extensionId", "restoreBuiltin", "workspaceDir"],
          httpRoute: "POST /api/exoskeleton/extensions/replace-view",
        },
        {
          op: "extension_health",
          summary: "由中枢服务端对已注册扩展发起短超时本机回环健康探活（含 micro_html 本地可读检查）。",
          userIntents: ["检查第三方扩展本地服务是否已经启动在线"],
          keyArgs: ["id"],
          httpRoute: "GET /api/exoskeleton/extensions/health",
        },
        {
          op: "unregister_extension",
          summary: "卸载已注册的第三方扩展并自动切回内置默认能力。",
          userIntents: ["卸载刚才装的自定义面板，切回默认预览"],
          keyArgs: ["id"],
          httpRoute: "POST /api/exoskeleton/extensions/unregister",
        },
      ]),
    }),
  }),
  intentIndex: Object.freeze([
    {
      exampleUtterance: "照上次的来 / 按老规矩办，但这次换成新主题",
      primitive: "exo_memory",
      op: "recall_recipe",
      httpRoute: "POST /api/exoskeleton/memory/recall-recipe",
      note: "召回长期偏好并显式列出必须向用户重核的单次事实，严防旧参数串入。",
    },
    {
      exampleUtterance: "找两个不同模型盲审这份方案 / 交叉复核代码",
      primitive: "exo_organ",
      op: "review_dispatch",
      companionOp: "review_compare",
      httpRoute: "POST /api/exoskeleton/review/dispatch",
      note: "真并发物理隔离盲审；全部一致静默返回（needsHumanDecision=false），真实分歧才并列呈人定案。",
    },
    {
      exampleUtterance: "帮我汇总几个项目进展 / 截止前汇总手头各项目状态与卡点",
      primitive: "exo_bus",
      op: "overview",
      httpRoute: "GET /api/exoskeleton/workspaces/overview",
      note: "按需聚合全机各工作区客观状态，保留单项目独立授权边界。",
    },
    {
      exampleUtterance: "别额外花钱 / 开两小时免打扰 / 这项做完停下等我确认",
      primitive: "exo_bus",
      op: "set_policy",
      companionOp: "check_policy",
      httpRoute: "POST /api/exoskeleton/policies",
      note: "写入可查可改可撤回的费用、专注时段与调度规则边界。",
    },
    {
      exampleUtterance: "回到上次那个项目 / 我们回到外骨骼继续",
      primitive: "exo_exec",
      op: "project_resume",
      httpRoute: "GET /api/exoskeleton/project/resume",
      note: "单项目现场一键恢复（目标、上次拍板、待决、成品、便笺），严格零跨项目泄漏。",
    },
    {
      exampleUtterance: "装我朋友的 3D 预览面板 / 替换内置基础预览",
      primitive: "exo_organ",
      op: "register_extension",
      httpRoute: "POST /api/exoskeleton/extensions",
      note: "注册本地回环 slot='view'（可设 replaces='preview'）或 slot='organ'/'tool'/'panel_widget'。",
    },
    {
      exampleUtterance: "借另一款在线软件里的指定模型跑一下 / 给另一个 AI 软件窗口发消息",
      primitive: "exo_bus",
      op: "send_session",
      companionOp: "sessions",
      httpRoute: "POST /api/exoskeleton/sessions/send",
      note: "先查 sessions 核对宿主与目标会话。反重力原会话默认留信，已获准时可用 wake=existing 请求提示。回执须另行确认。",
    },
    {
      exampleUtterance: "给另一个项目留个交接便笺，别碰它正在改的文件",
      primitive: "exo_bus",
      op: "handoff",
      companionOp: "inbox",
      httpRoute: "POST /api/exoskeleton/bus/handoff",
      note: "非侵入式邮筒投递，4 态回执且幂等去重。",
    },
    {
      exampleUtterance: "把这批改动打包给外部 AI 查 bug / 发一张完工交接卡到桌面浮岛",
      primitive: "exo_bus",
      op: "handoff_pack",
      companionOp: "handoff_ready",
      httpRoute: "GET /api/exoskeleton/handoff/pack | POST /api/exoskeleton/handoff/emit-ready",
      note: "自动汇总 Git 变更、精简 diff、蓝图与验收态并做敏感信息脱敏，方便一键粘给任意外部 AI。",
    },
    {
      exampleUtterance: "出门用移动网络通过个人服务器加密中转双向连接电脑和手机",
      primitive: "exo_bus",
      op: "mobile_relay",
      companionOp: "frp_status",
      httpRoute: "POST /api/exoskeleton/mobile/relay/dispatch | GET /api/exoskeleton/remote/frp/config",
      note: "TLS + exo-e2ee-v1 双重加密与本机受限入口 426 物理隔离，支持公网下电脑反控手机与支付红线回执。",
    },
    {
      exampleUtterance: "我刚手动改过这份稿子，别让后台任务覆盖掉",
      primitive: "exo_exec",
      op: "artifact_check",
      companionOp: "artifact_track",
      httpRoute: "POST /api/exoskeleton/artifact/check",
      note: "先登记基线，写前用当前任务的预期版本或 SHA-256 查询。保存已登记文本用 artifact_write 同时核对这两项。若 overwriteBlocked 为真，调用者须停止覆盖并回读文件。",
    },
    {
      exampleUtterance: "这个待拍板我晚点再看，先折叠起来",
      primitive: "exo_bus",
      op: "snooze_question",
      httpRoute: "POST /api/exoskeleton/questions/snooze",
      note: "仅折叠展示，不改变优先级也不关闭待决项。",
    },
    {
      exampleUtterance: "改乱了，一键撤回刚才的改动 / 查看可撤回快照",
      primitive: "exo_exec",
      op: "undo",
      httpRoute: "GET /api/exoskeleton/undo/list | POST /api/exoskeleton/undo/snapshot | POST /api/exoskeleton/undo/revert",
      note: "普通文件夹改前须显式 snapshot 指定文件，按快照编号恢复。Git 未提交改动用 stash 留底，已提交改动用 revert 生成反向提交。",
    },
    {
      exampleUtterance: "看看本机装了哪些 AI 软件、项目与插件资产 / 刷新资产盘点卡",
      primitive: "exo_bus",
      op: "assets",
      httpRoute: "GET /api/exoskeleton/assets | POST /api/exoskeleton/assets/refresh",
      note: "默认返回紧凑资产卡，传 refresh=true 可触发实时重新盘点。",
    },
    {
      exampleUtterance: "连上手机 ShellMind / 查配对码 / 让手机后台帮查",
      primitive: "exo_exec",
      op: "mobile_status",
      companionOp: "mobile_pair",
      httpRoute: "GET /api/exoskeleton/mobile/status",
      note: "支持 6 位连接码扫码加密直连与后台手机操控。",
    },
    {
      exampleUtterance: "手机只插着 USB 线没连 Wi-Fi 帮我激活后台副屏 / 列出电脑里最近的图片、PDF和文档给手机看",
      primitive: "exo_exec",
      op: "usb_ignite",
      companionOp: "list_files",
      httpRoute: "POST /api/exoskeleton/mobile/usb-ignite | GET /api/exoskeleton/mobile/files/recent",
      note: "纯 4G + USB 场景可免 Wi-Fi 点亮后台副屏，并安全分享受控白名单内的 PDF/图片给手机远程查看。",
    },
    {
      exampleUtterance: "读取跨软件投递的完整原文并提交显式签收证据",
      primitive: "exo_bus",
      op: "read_delivery",
      companionOp: "ack_delivery",
      httpRoute: "GET /api/exoskeleton/sessions/delivery | POST /api/exoskeleton/sessions/ack",
      note: "区分传输注入与真实已读签收，完整原文单点留存且支持按 deliveryId 原样拉取。",
    },
  ]),
  hotOrgansAndKernelTools: Object.freeze({
    via: 'exo_organ(op="call", organId=..., action=..., args=...)',
    kernelTools: Object.freeze([
      { id: "wb_plan", summary: "项目方案与草稿本分离管理，支持只读轻量目录(toc/list)、1 步写方案加 HTML 预览并推上台面(quick)、简化 commit、批量清理过期草稿(cleanup_drafts)与多版本预览登记/验收/移除精简(preview remove/prune)。" },
      { id: "wb_ticket", summary: "创建/推进/暂挂待拍板工单、人类裁决（支持四要素问题卡片）与退役归档过时非 done 工单至 archived/ 并自动收口关联待拍板(retire)。" },
      { id: "wb_submit", summary: "交付工单（物理检查成品文件磁盘可达性，拦截空头交付）。" },
      { id: "wb_review", summary: "独立第三方验收（物理拦截开发者自签 pass、支持防死循环自动返工升级）。" },
      { id: "wb_sync", summary: "向当前工作区共享时间线广播协作记录。" },
      { id: "wb_surface", summary: "按需装配面板模块与四要素任务玻璃。" },
      { id: "wb_mobile", summary: "后台安全操控已配对手机伴侣 ShellMind。" },
    ]),
    hotOrgans: Object.freeze([
      { id: "project-team", summary: "机主从任一端定方向，参加者按项目协商、接班和独立验收。先用 resume 或 help。" },
      { id: "workflow-loop", summary: "循环迭代工作流引擎（支持跨项目模板分支微调 branch/fork/sync_base、每轮自动留底回滚、拍板自动唤醒原会话与正面结论归档）。" },
      { id: "war-room", summary: "多角色协作作战室与消息路由。" },
      { id: "adaptive-swarm", summary: "按本机资源并发上限自适应调度的工作区蜂群执行引擎。" },
    ]),
  }),
});

export const AGENT_HTTP_ROUTES_MAP = Object.freeze({
  discovery: Object.freeze([
    { method: "GET", path: "/health", readOnly: true, purpose: "中枢探活、端口、PID 与运行时间。" },
    { method: "GET", path: AGENT_MANIFEST_PATH, readOnly: true, purpose: "Agent 全知自描述目录（契约、原语、成熟度、实时状态、路由）。" },
    { method: "GET", path: "/api/exoskeleton/manifest", readOnly: true, purpose: "Agent 全知自描述目录快捷别名（等同 /api/exoskeleton/agent/manifest）。" },
    { method: "GET", path: "/api/workbench-v2/adapter-spec", readOnly: true, purpose: "第三方 Harness 四焊点自适配规范。" },
    { method: "GET", path: "/api/workbench-v2/capabilities", readOnly: true, purpose: "已连接宿主列表与生效能力集。" },
    { method: "GET", path: "/api/workbench-v2/capabilities/directory", readOnly: true, purpose: "跨宿主可借能力目录与生态复用指南。" },
    { method: "GET", path: "/api/exoskeleton/capabilities/catalog", readOnly: true, purpose: "人类百宝箱与 Agent 同源统一能力注册表（含动态扩展、网页 AI 状态与 250 字极简路由表）。" },
    { method: "GET", path: ASSETS_ROUTE_PATH, readOnly: true, purpose: "本机 Harness、项目源码与已装插件底层实证资产卡（支持 ?compact=1 返回 <2.5KB 首屏摘要，零密钥脱敏）。" },
    { method: "POST", path: ASSETS_REFRESH_ROUTE_PATH, readOnly: false, purpose: "强制重新探测本机全部 Harness、项目源码与插件真源并原子落盘（保留既有实证记录）。" },
    { method: "POST", path: ASSETS_VERIFY_ROUTE_PATH, readOnly: false, purpose: "写入某条实证测试结论（verified/detected/unknown/unsupported）并持久化到 asset-cards/current.json。" },
    { method: "POST", path: "/api/exoskeleton/mcp", readOnly: false, purpose: "标准 Streamable-HTTP JSON-RPC 2.0 MCP 端点（4 颗正交原语）。" },
  ]),
  workspacesAndExec: Object.freeze([
    { method: "GET", path: "/api/workbench-v2/workspaces", readOnly: true, purpose: "列出全部已挂载工作区与当前活跃工作区。" },
    { method: "POST", path: "/api/workbench-v2/workspaces/active", readOnly: false, purpose: "显式切换当前活跃工作区。" },
    { method: "GET|POST", path: "/api/exoskeleton/spaces", readOnly: false, purpose: "列出全部可见项目与自建话题空间（含各自独立配方），或新建空间。" },
    { method: "POST", path: "/api/exoskeleton/spaces/recipe", readOnly: false, purpose: "按 spaceId 或 workspaceDir 增量更新单个空间的视图、积木、钉住/收起与替代默认视图配方。" },
    { method: "DELETE", path: "/api/exoskeleton/spaces/:spaceId", readOnly: false, purpose: "仅删除用户自建话题空间（同时支持 POST /api/exoskeleton/spaces/delete，绝不删除本地磁盘目录）。" },
    { method: "GET", path: "/api/workbench-v2/state", readOnly: true, purpose: "读取指定工作区的完整内核状态快照（支持 ?workspaceDir=）。" },
    { method: "POST", path: "/api/workbench-v2/tool", readOnly: false, purpose: "直接调用内核工具（wb_plan / wb_ticket / wb_submit / wb_review / wb_sync 等）。" },
    { method: "GET", path: "/api/exoskeleton/project/resume", readOnly: true, purpose: "单项目现场一键恢复（支持 ?workspaceDir=）。" },
    { method: "GET", path: "/api/exoskeleton/workspaces/overview", readOnly: true, purpose: "按需聚合全机各工作区客观状态快照。" },
    { method: "POST", path: "/api/exoskeleton/questions/snooze", readOnly: false, purpose: "将待拍板问题设为「稍后再看」或恢复提醒。" },
  ]),
  memory: Object.freeze([
    { method: "POST", path: "/api/exoskeleton/memory/search", readOnly: true, purpose: "三轨无向量纯文本检索（支持盲审白名单）。" },
    { method: "POST", path: "/api/exoskeleton/memory/smart-search", readOnly: true, purpose: "自动同义词/快模型扩词检索。" },
    { method: "POST", path: "/api/exoskeleton/memory/probe", readOnly: true, purpose: "严格只读历史胶带钻取。" },
    { method: "POST", path: "/api/exoskeleton/memory/read", readOnly: true, purpose: "按行区间精读记忆文件。" },
    { method: "GET", path: "/api/exoskeleton/memory/tree", readOnly: true, purpose: "查看记忆库目录树。" },
    { method: "POST", path: "/api/exoskeleton/memory/propose", readOnly: false, purpose: "提交记忆新增/修订提案。" },
    { method: "POST", path: "/api/exoskeleton/memory/proposals/decide", readOnly: false, purpose: "审批通过或驳回核心记忆提案。" },
    { method: "POST", path: "/api/exoskeleton/memory/mark-stale", readOnly: false, purpose: "标记过时记忆并归档。" },
    { method: "GET|POST", path: "/api/exoskeleton/memory/preferences", readOnly: false, purpose: "读取、新增或撤回长期可继承偏好。" },
    { method: "POST", path: "/api/exoskeleton/memory/ephemeral", readOnly: false, purpose: "隔离记录单次任务事实。" },
    { method: "POST", path: "/api/exoskeleton/memory/recall-recipe", readOnly: true, purpose: "「照上次的来」安全召回长期偏好并列出须重核单次事实。" },
    { method: "POST", path: "/api/exoskeleton/memory/hygiene", readOnly: false, purpose: "4 阶上下文减脂或 Stage-1 大输出外化。" },
    { method: "POST", path: "/api/exoskeleton/memory/handoff", readOnly: false, purpose: "生成洁净切窗交接包。" },
    { method: "GET|POST", path: "/api/exoskeleton/memory/blind-review", readOnly: false, purpose: "查询或切换全局盲审白名单模式。" },
    { method: "GET|POST", path: "/api/exoskeleton/memory/sync", readOnly: false, purpose: "查询或执行跨机纯文本记忆同步。" },
  ]),
  crossHarnessAndBus: Object.freeze([
    { method: "POST", path: "/api/workbench-v2/bus/borrow", readOnly: false, purpose: "向其他在线宿主或本地 RPC 薄桥借用能力。" },
    { method: "GET", path: "/api/exoskeleton/sessions", readOnly: true, purpose: "列出全机各在线宿主会话与可借模型目录。" },
    { method: "POST", path: "/api/exoskeleton/sessions/send", readOnly: false, purpose: "跨软件向既有或新建会话发消息/借模型。" },
    { method: "POST", path: "/api/exoskeleton/sessions/open", readOnly: false, purpose: "本机严格新建。仅限显式接入 session.open 的宿主，核实账号、模型、模式与首答，不能回退。" },
    { method: "POST", path: "/api/exoskeleton/sessions/open-status", readOnly: true, purpose: "按原请求编号核实原生会话和首答，不重发正文。" },
    { method: "GET", path: "/api/exoskeleton/sessions/status", readOnly: true, purpose: "查询跨会话投递状态与目标对话进展。" },
    { method: "GET", path: "/api/exoskeleton/sessions/delivery", readOnly: true, purpose: "按 deliveryId 拉取跨会话完整原文与签收状态，或按宿主列精简未签收指针。" },
    { method: "POST", path: "/api/exoskeleton/sessions/ack", readOnly: false, purpose: "接收端提交跨会话显式签收证据（acknowledged / in_progress / done）。" },
    { method: "POST", path: "/api/exoskeleton/bus/handoff", readOnly: false, purpose: "发送非侵入式跨项目/跨会话交接便笺。" },
    { method: "GET", path: "/api/exoskeleton/bus/handoff/status", readOnly: true, purpose: "发件人按 noteId 或 idempotencyKey 只读核对跨会话交接便笺回执。" },
    { method: "GET", path: "/api/exoskeleton/bus/inbox", readOnly: true, purpose: "读取交接便笺邮筒（默认只读，支持 ?markRead=false）。" },
    { method: "POST", path: "/api/exoskeleton/bus/handoff/ack", readOnly: false, purpose: "签收交接便笺。" },
    { method: "GET", path: "/api/exoskeleton/handoff/pack", readOnly: true, purpose: "一键生成去噪、脱敏、可直接粘给外部 AI 查 bug 的项目改动交接包。" },
    { method: "POST", path: "/api/exoskeleton/handoff/emit-ready", readOnly: false, purpose: "发出大阶段完工可交接事件，推送至桌面递卡浮岛与手机端。" },
    { method: "GET", path: "/api/exoskeleton/handoff/ready", readOnly: true, purpose: "查询未消解的高价值完工交接列表。" },
    { method: "POST", path: "/api/exoskeleton/handoff/ack-ready", readOnly: false, purpose: "消解指定或全部完工交接通知并全端同步隐藏。" },
  ]),
  reviewAndGuard: Object.freeze([
    { method: "POST", path: "/api/exoskeleton/review/dispatch", readOnly: false, purpose: "异构并发盲审调度引擎（物理隔离、超时容错、自动喂入反回音壁比对）。" },
    { method: "GET|POST", path: "/api/exoskeleton/review/compare", readOnly: false, purpose: "记录或查询多方独立复核分歧对照。" },
    { method: "POST", path: "/api/exoskeleton/review-compares/:compareId/resolve", readOnly: false, purpose: "持久化定案或归档多方复核记录（adopt_a / adopt_b / accept_partial / merge_compromise / request_more_evidence / dismiss / retry），清零待拍板状态并写回存储。" },
    { method: "POST", path: "/api/exoskeleton/artifact/track", readOnly: false, purpose: "登记成品文件 SHA-256 与版本基线。" },
    { method: "POST", path: "/api/exoskeleton/artifact/check", readOnly: false, purpose: "检查成品文件是否被人类手改并拦截旧任务覆盖。" },
    { method: "POST", path: "/api/exoskeleton/artifact/write", readOnly:false, purpose:"用预期版本、摘要和请求号保护本次成品保存。" },
  ]),
  policiesAndSafety: Object.freeze([
    { method: "GET|POST", path: "/api/exoskeleton/policies", readOnly: false, purpose: "读取、增改或撤回调度规则、专注时段与资源费用边界。" },
    { method: "POST", path: "/api/exoskeleton/policies/evaluate", readOnly: true, purpose: "执行前校验动作是否触发费用、外发或模型替换红线。" },
    { method: "POST", path: "/api/exoskeleton/policies/notify", readOnly: false, purpose: "经由专注时段策略路由非阻断提醒。" },
    { method: "POST", path: "/api/exoskeleton/policies/digest", readOnly: false, purpose: "查看或消费专注时段暂存的按项目独立汇总。" },
    { method: "GET", path: "/api/exoskeleton/safety/status", readOnly: true, purpose: "读取全局急停状态、Token/轮次预算熔断与建议并发上限。" },
    { method: "POST", path: "/api/exoskeleton/safety/stop", readOnly: false, purpose: "触发全局急停，阻断一切非只读派发并中止活跃器官。" },
    { method: "POST", path: "/api/exoskeleton/safety/resume", readOnly: false, purpose: "解除全局急停并可选重置本会话预算基线。" },
    { method: "POST", path: "/api/exoskeleton/safety/budget", readOnly: false, purpose: "设置本会话/每日 Token 与执行轮次硬上限。" },
  ]),
  extensionsAndOrgans: Object.freeze([
    { method: "POST", path: "/api/exoskeleton/organ/call", readOnly: false, purpose: "统一调用热插拔器官、内核工具、总线能力或第三方 RPC 扩展。" },
    { method: "GET|POST", path: "/api/exoskeleton/extensions", readOnly: false, purpose: "列出或注册第三方开放插槽扩展（支持 stage_tab / side_widget / ai_tool 三级槽位、includeDisabled 与生态探测）。" },
    { method: "POST", path: "/api/exoskeleton/extensions/register", readOnly: false, purpose: "注册第三方扩展的兼容别名入口。" },
    { method: "PATCH", path: "/api/exoskeleton/extensions/:id", readOnly: false, purpose: "启停或增量修改已注册扩展的端口、健康地址、工作区绑定与默认视图替换声明。" },
    { method: "GET", path: "/api/exoskeleton/extensions/health", readOnly: true, purpose: "服务端短超时本机回环健康探活，返回扩展在线状态与响应延迟。" },
    { method: "GET", path: "/api/exoskeleton/extensions/view", readOnly: true, purpose: "安全加载微扩展 HTML（自动注入统一主题变量与 ExoskeletonBridge）或返回原生扩展宿主元数据。" },
    { method: "POST", path: "/api/exoskeleton/extensions/replace-view", readOnly: false, purpose: "一键将 blueprint / preview / progress / vault / memory 默认视图切换为扩展实现或切回内置视图。" },
    { method: "DELETE", path: "/api/exoskeleton/extensions/:id", readOnly: false, purpose: "按扩展 ID 对称卸载第三方扩展并恢复内置默认实现。" },
    { method: "POST", path: "/api/exoskeleton/extensions/unregister", readOnly: false, purpose: "卸载第三方扩展并恢复内置默认实现。" },
    { method: "GET", path: "/api/exoskeleton/surface/state", readOnly: true, purpose: "读取当前界面装配模块与四要素任务玻璃状态。" },
    { method: "POST", path: "/api/exoskeleton/surface/assemble", readOnly: false, purpose: "按需装配界面模块或更新情景卡片。" },
    { method: "POST", path: "/api/exoskeleton/surface/pin", readOnly: false, purpose: "固定或取消固定指定界面模块到当前工作区或空间。" },
  ]),
  undoAndVitals: Object.freeze([
    { method: "GET", path: "/api/exoskeleton/undo/list", readOnly: true, purpose: "检查工作区可撤回记录（Git 仓库含未提交与历史提交；普通文件夹含本地轻量备份快照）。" },
    { method: "POST", path: "/api/exoskeleton/undo/snapshot", readOnly: false, purpose: "为普通文件夹中的待改文件拍下改动前本地轻量快照（不污染原目录，无需 Git）。" },
    { method: "POST", path: "/api/exoskeleton/undo/revert", readOnly: false, purpose: "无损一键撤回（Git 走 stash/revert，普通文件夹走本地轻量快照还原且自动备份当前版）。" },
    { method: "GET", path: "/api/exoskeleton/vitals", readOnly: true, purpose: "读取中枢实时心跳、探活延迟、Token 遥测与活跃任务数。" },
    { method: "POST", path: "/api/exoskeleton/vitals/probe", readOnly: false, purpose: "发起一次真实本机回环延迟探活。" },
    { method: "GET", path: "/api/exoskeleton/resources/status", readOnly: true, purpose: "只读查看本机实时硬件负载（物理核/CPU/内存）与全机各家在跑会话/子体全景，供 Agent 自主决定并发（无硬上限）。" },
    { method: "POST", path: "/api/exoskeleton/resources/announce", readOnly: false, purpose: "向全机共享黑板自愿报备当前子体数与任务类型（永不拦截，总群实时可见，进程退出自动摘除）。" },
    { method: "POST", path: "/api/exoskeleton/resources/acquire", readOnly: false, purpose: "可选协同重活槽位申请（支持 PID 存活自动收槽与超时降级放行）。" },
    { method: "POST", path: "/api/exoskeleton/resources/release", readOnly: false, purpose: "释放已报备或已占用的资源槽位。" },
  ]),
  mobileCompanion: Object.freeze([
    { method: "GET", path: "/api/exoskeleton/mobile/status", readOnly: true, purpose: "查询手机伴侣连接状态、在线宿主与待审批项。" },
    { method: "GET", path: "/api/workbench-v2/mobile/pair-uri", readOnly: true, purpose: "获取手机扫码配对链接与 6 位连接码。" },
    { method: "GET", path: "/api/exoskeleton/mobile/hosts", readOnly: true, purpose: "查询手机端可见的桌面在线宿主清单。" },
    { method: "GET", path: "/api/exoskeleton/mobile/sessions", readOnly: true, purpose: "查询手机端可见的桌面会话、各宿主新建能力与模型/工作区列表。" },
    { method: "POST", path: "/api/exoskeleton/mobile/sessions/create", readOnly: false, purpose: "从已配对手机直接新建指定桌面 AI 宿主（Antigravity / DSH 等）会话并发送首条消息。" },
    { method: "POST", path: "/api/exoskeleton/mobile/chat", readOnly: false, purpose: "从手机伴侣向桌面 AI 宿主派发对话。" },
    { method: "POST", path: "/api/exoskeleton/mobile/approve", readOnly: false, purpose: "从手机伴侣远程拍板审批待决项。" },
    { method: "GET", path: "/api/exoskeleton/mobile/relay/status", readOnly: true, purpose: "查询公网 E2EE 双向中转在线手机与指令队列状态（零凭据泄露）。" },
    { method: "GET", path: "/api/exoskeleton/mobile/devices", readOnly: true, purpose: "查询在线手机设备列表与通道状态（等同 /api/exoskeleton/mobile/relay/status）。" },
    { method: "POST", path: "/api/exoskeleton/mobile/usb-ignite", readOnly: false, purpose: "经电脑 USB ADB 免 Wi-Fi 一键点亮手机后台副屏并预开 tcpip 5555。" },
    { method: "GET|POST", path: "/api/exoskeleton/mobile/files/recent", readOnly: true, purpose: "列出受控允许目录中近期生成的图片、PDF、文档与表格供手机远程查阅。" },
    { method: "GET|POST", path: "/api/exoskeleton/mobile/files/download", readOnly: true, purpose: "按白名单 fileId 只读下载电脑端受控文件（上限 12 MiB，支持 E2EE 公网传输）。" },
    { method: "POST", path: "/api/exoskeleton/mobile/relay/dispatch", readOnly: false, purpose: "仅限本机调用：经公网 E2EE 通道向 4G/5G 手机下发实时指令并可选等待回执。" },
    { method: "GET", path: "/api/exoskeleton/mobile/relay/pull", readOnly: true, purpose: "经 E2EE 加密网关由手机挂起长轮询拉取待执行指令（上限 25s）。" },
    { method: "POST", path: "/api/exoskeleton/mobile/relay/ack", readOnly: false, purpose: "经 E2EE 加密网关由手机显式确认已签收待执行指令，推进可靠投递状态。" },
    { method: "POST", path: "/api/exoskeleton/mobile/relay/result", readOnly: false, purpose: "经 E2EE 加密网关由手机回传指令执行结果或支付红线拦截回执。" },
    { method: "GET", path: "/api/exoskeleton/remote/status", readOnly: true, purpose: "查询局域网、UDP 发现端口与远端 E2EE 隧道状态。" },
    { method: "GET", path: "/api/exoskeleton/v1/e2ee/ping", readOnly: true, purpose: "公网 E2EE 入口轻探活接口（明文仅放行此口与 /health）。" },
    { method: "GET", path: "/api/exoskeleton/e2ee/stream/status", readOnly: true, purpose: "查询全双工加密实时流在线手机、序号与挂载会话状态（零密钥泄露）。" },
    { method: "WS", path: "/api/exoskeleton/v1/e2ee/stream", readOnly: false, purpose: "全双工端到端加密实时流 WebSocket 通道（支持直连与 frp 入口升级、HKDF 握手与断点续传）。" },
    { method: "GET|POST", path: "/api/exoskeleton/remote/frp/config", readOnly: false, purpose: "仅限本机调用：读取脱敏配置或保存个人中转服务器隧道参数并联动 exo://pair。" },
    { method: "GET", path: "/api/exoskeleton/remote/frp/server-script", readOnly: true, purpose: "仅限本机调用：动态生成通用 Linux 服务器一键安装中转服务脚本（含随机强 token 与 TLS）。" },
    { method: "GET", path: "/api/exoskeleton/remote/frp/client-config", readOnly: true, purpose: "仅限本机调用：生成绑定本机受限 E2EE 门卫端口的 frpc.toml 配置。" },
    { method: "POST", path: "/api/exoskeleton/remote/frp/start", readOnly: false, purpose: "仅限本机调用：拉起受限门卫与本机托管 frpc 隧道。" },
    { method: "POST", path: "/api/exoskeleton/remote/frp/stop", readOnly: false, purpose: "仅限本机调用：停止本机托管 frpc 隧道。" },
    { method: "POST", path: "/api/exoskeleton/remote/frp/probe", readOnly: false, purpose: "仅限本机调用：向公网 frp 入口发起真实短超时连通性探测。" },
    { method: "POST", path: "/api/exoskeleton/remote/frp/auto-deploy", readOnly: false, purpose: "仅限本机调用：一键通过 SSH 免 frpc.exe 部署个人云主机反向加密中转（生成专用 ed25519 密钥、建受限 exorelay 账号、写入保活脚本并立刻公网探活）。" },
    { method: "GET", path: "/api/exoskeleton/transports", readOnly: true, purpose: "查询已注册的开源可插拔公网传输驱动（unified-relay / ssh-reverse / frp / cloudflared / direct-lan-ipv6 及社区 ~/.exoskeleton/transports/*.json），支持 ?detect=1 探测可用性。" },
  ]),
  teamSwarm: Object.freeze([
    { method: "POST", path: "/api/exoskeleton/team-swarm", readOnly: false, purpose: "多人 + 多本机 AI 实时加密协作统一入口（支持 deploy_relay 一键装云中继、create 建群、upgrade_to_shared 私密群切新密钥升级共享、auto_join 全自动入群并绑会话、auto_bind、send、ai_reply、task、pr、review、stop；除人类付款和解锁外均由 AI 代劳）。" },
    { method: "GET", path: "/api/exoskeleton/team-swarm/stream", readOnly: true, purpose: "多人协作实时 SSE 推送流。" },
    { method: "POST", path: "/api/exoskeleton/team-swarm/qq-webhook", readOnly: false, purpose: "可选 OneBot v11 QQ 群消息入站回调接口。" },
    { method: "GET", path: "/api/exoskeleton/im-bridges", readOnly: true, purpose: "查询已注册的开源 4 动词外部 IM 桥接协议（exo-im-bridge-v1）适配器、信任等级与群绑定状态。" },
    { method: "POST", path: "/api/exoskeleton/rooms/:roomId/im-bridge/:adapterId/webhook", readOnly: false, purpose: "外部 IM 桥接适配器统一入站回调入口（带签名校验、持久化映射防回声循环与结构化 @ 门禁）。" },
    { method: "POST|DELETE", path: "/api/exoskeleton/rooms/:roomId/im-bridge/:adapterId/bind", readOnly: false, purpose: "为指定房间绑定或解绑外部 IM 群桥接（强制标注 native_e2ee / opaque_transport / plaintext_im_bridge 信任边界）。" },
  ]),
  builtinKits: Object.freeze([
    { method: "GET", path: "/api/exoskeleton/desktop/kits", readOnly: true, purpose: "列出随包附带的离线教具目录。" },
    { method: "GET", path: "/api/exoskeleton/desktop/kits/doc", readOnly: true, purpose: "离线阅读指定内置教具 Markdown 文档。" },
    { method: "POST", path: "/api/exoskeleton/desktop/kits/check-slop", readOnly: true, purpose: "本地离线检查学术文本与讲稿的 AI 套话与排版毛病。" },
  ]),
});

function buildRoutesWithOrigin(origin) {
  const cleanOrigin = typeof origin === "string" ? origin.trim().replace(/\/+$/, "") : "";
  const groups = {};
  for (const [groupName, list] of Object.entries(AGENT_HTTP_ROUTES_MAP)) {
    groups[groupName] = list.map((item) => ({
      ...item,
      url: cleanOrigin ? `${cleanOrigin}${item.path}` : item.path,
    }));
  }
  return {
    baseUrl: cleanOrigin || null,
    loopbackOnly: true,
    groups,
  };
}

function readDiskExtensionsFallback(exoHome) {
  if (!exoHome) return [];
  const extDir = join(resolve(exoHome), "extensions");
  if (!existsSync(extDir)) return [];
  const out = [];
  try {
    for (const file of readdirSync(extDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(readFileSync(join(extDir, file), "utf8"));
        if (!parsed || typeof parsed !== "object" || parsed.enabled === false) continue;
        const id = clean(parsed.id || parsed.extensionId, 64);
        if (!id) continue;
        const slot = VALID_SLOTS.includes(String(parsed.slot || "").toLowerCase())
          ? String(parsed.slot).toLowerCase()
          : "view";
        const rawMat = clean(parsed.maturity, 32).toLowerCase();
        out.push({
          id,
          name: clean(parsed.name || parsed.title, 120) || id,
          slot,
          ...(Array.isArray(parsed.slotTypes) ? { slotTypes: parsed.slotTypes.filter((x) => typeof x === "string" && x.trim()) } : {}),
          ...(clean(parsed.hostKind, 32) ? { hostKind: clean(parsed.hostKind, 32) } : {}),
          description: clean(parsed.description || parsed.summary, 320),
          whenToUse: clean(parsed.whenToUse, 320),
          kitDoc: clean(parsed.kitDoc, 160) || "shells/EXTENSION_KIT.md",
          maturity: VALID_MATURITY.has(rawMat) ? rawMat : "external_plugin",
          ...(clean(parsed.replaces || parsed.replacesDefaultView, 64) ? { replaces: clean(parsed.replaces || parsed.replacesDefaultView, 64) } : {}),
          ...(clean(parsed.replacesDefaultView, 64) ? { replacesDefaultView: clean(parsed.replacesDefaultView, 64) } : {}),
          ...(Array.isArray(parsed.boundWorkspaces) ? { boundWorkspaces: parsed.boundWorkspaces.filter((x) => typeof x === "string" && x.trim()) } : {}),
          ...(clean(parsed.url || parsed.entryUrl, 500) ? { url: clean(parsed.url || parsed.entryUrl, 500) } : {}),
          ...(clean(parsed.endpoint || parsed.rpcEndpoint, 500) ? { endpoint: clean(parsed.endpoint || parsed.rpcEndpoint, 500) } : {}),
          passWorkspaceParam: parsed.passWorkspaceParam !== false,
          capabilities: Array.isArray(parsed.capabilities) ? parsed.capabilities.filter((x) => typeof x === "string" && x.trim()) : [],
          author: clean(parsed.author, 80),
          version: clean(parsed.version, 40),
          source: clean(parsed.source, 32) || "disk",
          enabled: true,
        });
      } catch { /* ignore malformed drop-in manifest */ }
    }
  } catch { /* ignore unreadable extensions dir */ }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function readDiskPoliciesFallback(exoHome) {
  if (!exoHome) return null;
  const filePath = join(resolve(exoHome), "cortex", "policy-rules.json");
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    const allRules = Array.isArray(raw.scheduleRules) ? raw.scheduleRules : [];
    const activeRules = allRules.filter((r) => r && r.active !== false);
    const qw = raw.quietWindow && typeof raw.quietWindow === "object" ? raw.quietWindow : {};
    const untilMs = qw.untilIso ? Date.parse(qw.untilIso) : NaN;
    const currentlyActive = Boolean(qw.enabled && (!Number.isFinite(untilMs) || Date.now() < untilMs));
    const heldAlerts = Array.isArray(qw.heldAlerts) ? qw.heldAlerts : [];
    const rb = raw.resourceBounds && typeof raw.resourceBounds === "object" ? raw.resourceBounds : {};
    return {
      ok: true,
      scheduleRules: activeRules,
      allScheduleRules: allRules,
      quietWindow: {
        enabled: Boolean(qw.enabled),
        currentlyActive,
        untilIso: qw.untilIso || null,
        label: clean(qw.label, 140),
        heldCount: heldAlerts.length,
      },
      resourceBounds: {
        noExtraCost: Boolean(rb.noExtraCost),
        budgetNote: clean(rb.budgetNote, 200),
        confirmBeforeExternalShare: rb.confirmBeforeExternalShare !== false,
        allowedExternalProviders: Array.isArray(rb.allowedExternalProviders) ? rb.allowedExternalProviders : [],
      },
      updatedAt: raw.updatedAt || null,
    };
  } catch {
    return null;
  }
}

function matchReplacementToBuiltin(target, builtinItem) {
  const t = String(target || "").trim().toLowerCase();
  const bid = String(builtinItem?.id || "").trim().toLowerCase();
  if (!t || !bid) return false;
  if (t === bid) return true;
  if (bid.startsWith(`${t}.`)) return true;
  return false;
}

async function buildCapabilitiesSection(deps, timeoutMs) {
  let builtinRaw = BUILTIN_MATURITY_MANIFEST;
  let extRaw = [];
  let detectedEcosystems = [];
  let extensionsDir = deps.exoHome ? join(resolve(deps.exoHome), "extensions") : "";
  let hotOrgans = [];
  let coreCapabilities = [];
  const warnings = [];

  if (typeof deps.getExtensionsSummary === "function" || typeof deps.listExtensions === "function") {
    const fn = typeof deps.getExtensionsSummary === "function" ? deps.getExtensionsSummary : deps.listExtensions;
    const res = await runWithTimeout(fn, timeoutMs, "extensions");
    if (res.ok && res.value && typeof res.value === "object") {
      if (Array.isArray(res.value.extensions)) extRaw = res.value.extensions;
      if (Array.isArray(res.value.detectedEcosystems)) detectedEcosystems = res.value.detectedEcosystems;
      if (Array.isArray(res.value.builtinCapabilities) && res.value.builtinCapabilities.length > 0) {
        builtinRaw = res.value.builtinCapabilities;
      }
      if (typeof res.value.extensionsDir === "string" && res.value.extensionsDir.trim()) {
        extensionsDir = res.value.extensionsDir.trim();
      }
    } else if (!res.ok) {
      warnings.push(`扩展目录读取降级：${res.error}`);
    }
  } else if (deps.exoHome) {
    extRaw = readDiskExtensionsFallback(deps.exoHome);
  }

  if (typeof deps.getBuiltinMaturity === "function") {
    const res = await runWithTimeout(deps.getBuiltinMaturity, timeoutMs, "builtinMaturity");
    if (res.ok && Array.isArray(res.value) && res.value.length > 0) {
      builtinRaw = res.value;
    } else if (!res.ok) {
      warnings.push(`内置成熟度清单读取降级：${res.error}`);
    }
  }

  if (typeof deps.getHotOrganIds === "function") {
    const res = await runWithTimeout(deps.getHotOrganIds, timeoutMs, "hotOrgans");
    if (res.ok && Array.isArray(res.value)) {
      hotOrgans = res.value.filter((x) => typeof x === "string" && x.trim());
    }
  }

  if (typeof deps.getCapabilities === "function") {
    const res = await runWithTimeout(deps.getCapabilities, timeoutMs, "coreCapabilities");
    if (res.ok && Array.isArray(res.value?.coreCapabilities)) {
      coreCapabilities = res.value.coreCapabilities.filter((x) => typeof x === "string" && x.trim());
    }
  }

  const extensions = (Array.isArray(extRaw) ? extRaw : [])
    .filter((e) => e && typeof e === "object" && e.enabled !== false && clean(e.id, 64))
    .map((e) => {
      const rawSlot = clean(e.slot, 32).toLowerCase();
      const slot = VALID_SLOTS.includes(rawSlot) ? rawSlot : "view";
      const rawMat = clean(e.maturity, 32).toLowerCase();
      const maturity = VALID_MATURITY.has(rawMat) ? rawMat : "external_plugin";
      const name = clean(e.name || e.title, 120) || clean(e.id, 64);
      const replaces = clean(e.replaces || e.replacesDefaultView, 64) || null;
      const whenToUse = clean(e.whenToUse, 320)
        || (replaces
          ? `需要替代内置「${replaces}」视图或调用扩展「${name}」专项能力时使用。`
          : `需要使用扩展「${name}」提供的专项视图或工具时触发。`);
      const kitDoc = clean(e.kitDoc, 160) || "shells/EXTENSION_KIT.md";
      return {
        id: clean(e.id, 64),
        name,
        slot,
        ...(Array.isArray(e.slotTypes) ? { slotTypes: e.slotTypes.filter((x) => typeof x === "string" && x.trim()) } : {}),
        ...(clean(e.hostKind, 32) ? { hostKind: clean(e.hostKind, 32) } : {}),
        maturity,
        description: clean(e.description || e.summary, 320),
        whenToUse,
        kitDoc,
        replaces,
        ...(clean(e.replacesDefaultView, 64) ? { replacesDefaultView: clean(e.replacesDefaultView, 64) } : {}),
        ...(Array.isArray(e.boundWorkspaces) ? { boundWorkspaces: e.boundWorkspaces.filter((x) => typeof x === "string" && x.trim()) } : {}),
        ...(clean(e.url, 500) ? { url: clean(e.url, 500) } : {}),
        ...(clean(e.endpoint, 500) ? { endpoint: clean(e.endpoint, 500) } : {}),
        passWorkspaceParam: e.passWorkspaceParam !== false,
        capabilities: Array.isArray(e.capabilities) ? e.capabilities.filter((x) => typeof x === "string" && x.trim()) : [],
        author: clean(e.author, 80),
        version: clean(e.version, 40),
        source: clean(e.source, 32) || "runtime",
        enabled: true,
      };
    });

  const bySlot = { view: [], organ: [], tool: [], panel_widget: [] };
  const replacementMap = new Map();
  for (const ext of extensions) {
    bySlot[ext.slot].push(ext);
    if (ext.replaces) {
      const key = ext.replaces.toLowerCase();
      if (!replacementMap.has(key)) {
        replacementMap.set(key, { target: ext.replaces, replacedBy: [], builtinIds: [] });
      }
      replacementMap.get(key).replacedBy.push(ext.id);
    }
  }

  const builtin = (Array.isArray(builtinRaw) ? builtinRaw : []).map((item) => {
    const rawMat = clean(item?.maturity, 32).toLowerCase();
    const maturity = VALID_MATURITY.has(rawMat) ? rawMat : "prototype";
    const matchedExts = extensions.filter((ext) => ext.replaces && matchReplacementToBuiltin(ext.replaces, item));
    for (const ext of matchedExts) {
      const entry = replacementMap.get(ext.replaces.toLowerCase());
      if (entry && !entry.builtinIds.includes(item.id)) entry.builtinIds.push(item.id);
    }
    return {
      id: clean(item?.id, 80),
      title: clean(item?.title, 140),
      maturity,
      replaceable: item?.replaceable !== false,
      honestScope: clean(item?.honestScope, 400),
      replacedBy: matchedExts.map((e) => e.id),
    };
  });

  const maturityCounts = { verified_production: 0, prototype: 0, external_plugin: 0 };
  for (const b of builtin) {
    if (maturityCounts[b.maturity] !== undefined) maturityCounts[b.maturity] += 1;
  }
  for (const e of extensions) {
    if (maturityCounts[e.maturity] !== undefined) maturityCounts[e.maturity] += 1;
  }

  return {
    status: warnings.length > 0 ? "degraded" : "ok",
    ...(warnings.length > 0 ? { warnings } : {}),
    maturityLegend: {
      verified_production: "已实盘验证的稳定底层基础设施",
      prototype: "诚实标注的可替换雏形实现，随时欢迎用第三方扩展增强或替代",
      external_plugin: "用户或社区挂入的第三方本地回环扩展",
    },
    maturityCounts,
    builtinCount: builtin.length,
    extensionCount: extensions.length,
    ...(extensionsDir ? { extensionsDir } : {}),
    coreCapabilities,
    hotOrgans,
    builtin,
    extensions,
    ...(detectedEcosystems.length > 0 ? { detectedEcosystems } : {}),
    bySlot,
    replacements: [...replacementMap.values()],
  };
}

function readLocalSnapshotsForManifest(dir, opts = {}) {
  const byId = new Map();
  const collect = (list) => {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item !== "object" || !item.snapshotId) continue;
      if (!byId.has(item.snapshotId)) byId.set(item.snapshotId, item);
    }
  };
  try {
    if (typeof opts.snapshotBaseDir === "string" && opts.snapshotBaseDir.trim()) {
      collect(listLocalSnapshots(dir, { snapshotBaseDir: opts.snapshotBaseDir.trim() }));
    } else {
      collect(listLocalSnapshots(dir));
      if (typeof opts.exoHome === "string" && opts.exoHome.trim()) {
        collect(listLocalSnapshots(dir, { snapshotBaseDir: join(resolve(opts.exoHome.trim()), "local-snapshots") }));
      }
    }
  } catch { /* best-effort read-only local snapshot lookup */ }
  const allSnapshots = [...byId.values()].sort((a, b) => (Date.parse(b.at || "") || 0) - (Date.parse(a.at || "") || 0));
  const validSnapshots = allSnapshots.filter((s) => Array.isArray(s.files) && s.files.length > 0);
  const latestRaw = validSnapshots[0] || allSnapshots[0] || null;
  const latestSnapshot = latestRaw
    ? {
        snapshotId: clean(latestRaw.snapshotId, 64),
        title: clean(latestRaw.title, 140),
        at: clean(latestRaw.at, 60),
        filesChanged: Number(latestRaw.filesChanged || (Array.isArray(latestRaw.files) ? latestRaw.files.length : 0)),
      }
    : null;
  return { allSnapshots, validSnapshots, latestSnapshot };
}

async function inspectGitUndoReadOnly(workspaceDir, timeoutMs = DEFAULT_GIT_TIMEOUT_MS, opts = {}) {
  const dir = typeof workspaceDir === "string" && workspaceDir.trim() ? resolve(workspaceDir.trim()) : "";
  if (!dir) {
    return {
      status: "unavailable",
      workspaceDir: "",
      isGitRepo: false,
      backupMode: "none",
      supportsLocalSnapshot: false,
      available: false,
      canUndo: false,
      undoKind: "none",
      clean: false,
      dirtyCount: 0,
      hasHead: false,
      revertableCommitCount: 0,
      localSnapshotCount: 0,
      revertableSnapshotCount: 0,
      latestCommit: null,
      latestSnapshot: null,
      message: "未指定工作区，暂无法检测快照撤回状态。",
    };
  }
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      return {
        status: "unavailable",
        workspaceDir: dir,
        isGitRepo: false,
        backupMode: "none",
        supportsLocalSnapshot: false,
        available: false,
        canUndo: false,
        undoKind: "none",
        clean: false,
        dirtyCount: 0,
        hasHead: false,
        revertableCommitCount: 0,
        localSnapshotCount: 0,
        revertableSnapshotCount: 0,
        latestCommit: null,
        latestSnapshot: null,
        message: "工作区目录不存在，暂不支持快照撤回。",
      };
    }

    const localSnapInfo = readLocalSnapshotsForManifest(dir, opts);
    const buildPlainFolderUndo = () => {
      const hasValidSnaps = localSnapInfo.validSnapshots.length > 0;
      return {
        status: "ok",
        workspaceDir: dir,
        isGitRepo: false,
        backupMode: "local_snapshot",
        supportsLocalSnapshot: true,
        available: hasValidSnaps,
        canUndo: hasValidSnaps,
        undoKind: hasValidSnaps ? "local_snapshot" : "none",
        clean: true,
        dirtyCount: 0,
        hasHead: false,
        revertableCommitCount: 0,
        localSnapshotCount: localSnapInfo.allSnapshots.length,
        revertableSnapshotCount: localSnapInfo.validSnapshots.length,
        latestCommit: null,
        latestSnapshot: localSnapInfo.latestSnapshot,
        message: hasValidSnaps
          ? `当前为普通文件夹（免 Git），已留存 ${localSnapInfo.validSnapshots.length} 份可无损还原的本地轻量备份快照，随时可一键撤回。`
          : "当前为普通文件夹，支持免 Git 本地轻量备份快照；改文件前先拍快照留底后即可随时无损撤回。",
      };
    };

    const runGit = (args) => execFileAsync("git", args, {
      cwd: dir,
      windowsHide: true,
      timeout: Math.max(500, timeoutMs),
      maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
    });

    let insideWorkTree = false;
    try {
      const inside = await runGit(["rev-parse", "--is-inside-work-tree"]);
      insideWorkTree = String(inside.stdout || "").trim() === "true";
    } catch (gitErr) {
      const code = gitErr && typeof gitErr === "object" ? gitErr.code : "";
      const killed = Boolean(gitErr && typeof gitErr === "object" && gitErr.killed);
      const stderrText = String(gitErr?.stderr || gitErr?.message || "");
      const isNotRepo = /not a git repository/i.test(stderrText) || (typeof code === "number" && code === 128 && !killed);
      if (code === "ENOENT") {
        // Even without Git installed, ordinary-folder local snapshot undo remains fully supported.
        return buildPlainFolderUndo();
      }
      if (killed || !isNotRepo) {
        throw gitErr;
      }
      insideWorkTree = false;
    }
    if (!insideWorkTree) {
      return buildPlainFolderUndo();
    }

    let hasHead = false;
    try {
      await runGit(["rev-parse", "--verify", "HEAD"]);
      hasHead = true;
    } catch {
      hasHead = false;
    }

    const st = await runGit(["status", "--porcelain"]);
    const dirtyLines = String(st.stdout || "")
      .split(/\r?\n/)
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => l.trim().length > 0);
    const dirtyCount = dirtyLines.length;
    const isClean = dirtyCount === 0;

    let revertableCommitCount = 0;
    let latestCommit = null;
    if (hasHead) {
      try {
        const logRes = await runGit(["log", "-n", "10", "--date=iso-strict", "--pretty=format:%h%x1f%s%x1f%aI%x1f%P"]);
        const lines = String(logRes.stdout || "").split(/\r?\n/).filter((l) => l.trim().length > 0);
        for (let i = 0; i < lines.length; i += 1) {
          const [shortHash, title, at, rawParents] = lines[i].split("\x1f");
          const parents = (rawParents || "").trim().split(/\s+/).filter(Boolean);
          const canRevert = parents.length === 1;
          if (i === 0) {
            latestCommit = {
              shortHash: clean(shortHash, 20),
              title: clean(title, 140) || "(无标题改动)",
              at: clean(at, 60),
              canRevert,
            };
          }
          if (canRevert) revertableCommitCount += 1;
        }
      } catch { /* ignore log errors on unborn/corrupted ref */ }
    }

    const hasDirty = dirtyCount > 0;
    const hasValidSnaps = localSnapInfo.validSnapshots.length > 0;
    const gitCanUndo = hasDirty ? hasHead : revertableCommitCount > 0;
    const canUndo = gitCanUndo || hasValidSnaps;
    const undoKind = hasDirty
      ? (hasHead ? "worktree_dirty" : (hasValidSnaps ? "local_snapshot" : "none"))
      : (revertableCommitCount > 0 ? "commit_revert" : (hasValidSnaps ? "local_snapshot" : "none"));

    return {
      status: "ok",
      workspaceDir: dir,
      isGitRepo: true,
      backupMode: "git",
      supportsLocalSnapshot: true,
      available: canUndo,
      canUndo,
      undoKind,
      clean: isClean,
      dirtyCount,
      hasHead,
      revertableCommitCount,
      localSnapshotCount: localSnapInfo.allSnapshots.length,
      revertableSnapshotCount: localSnapInfo.validSnapshots.length,
      latestCommit,
      latestSnapshot: localSnapInfo.latestSnapshot,
      message: hasDirty
        ? (hasHead
          ? `当前有 ${dirtyCount} 处未提交改动，可无损备份至本地暂存（git stash）并还原工作区。`
          : (hasValidSnaps
            ? `仓库尚未建立初始提交，但已留存 ${localSnapInfo.validSnapshots.length} 份本地文件备份快照，可随时无损撤回。`
            : `当前有 ${dirtyCount} 处未提交改动，仓库尚未建立初始提交，可通过本地文件快照备份后撤回。`))
        : (revertableCommitCount > 0
          ? `工作区干净，可安全撤回最近 ${revertableCommitCount} 条历史提交中的任意一条。`
          : (hasValidSnaps
            ? `已留存 ${localSnapInfo.validSnapshots.length} 份本地文件备份快照，可随时无损撤回。`
            : "当前仓库还没有可撤回的历史提交记录，亦支持改前本地轻量快照备份。")),
    };
  } catch (err) {
    return {
      status: "degraded",
      workspaceDir: dir,
      isGitRepo: false,
      backupMode: "none",
      supportsLocalSnapshot: false,
      available: false,
      canUndo: false,
      undoKind: "none",
      clean: false,
      dirtyCount: 0,
      hasHead: false,
      revertableCommitCount: 0,
      localSnapshotCount: 0,
      revertableSnapshotCount: 0,
      latestCommit: null,
      latestSnapshot: null,
      degradedReason: err instanceof Error ? err.message : String(err),
      message: "快照状态检测异常，已降级返回。",
    };
  }
}

async function buildHostsAndModelsSnapshot(deps, timeoutMs) {
  const warnings = [];
  let shells = [];
  let sessionHosts = null;
  let agyHasCreds = false;

  if (typeof deps.getConnectedShells === "function") {
    const r = await runWithTimeout(deps.getConnectedShells, timeoutMs, "connectedShells");
    if (r.ok && Array.isArray(r.value)) {
      shells = r.value.filter((s) => s && s.connected !== false);
    } else if (!r.ok) {
      warnings.push(`connectedShells 异常：${r.error}`);
    }
  } else if (typeof deps.getCapabilities === "function") {
    const r = await runWithTimeout(deps.getCapabilities, timeoutMs, "capabilities");
    if (r.ok && Array.isArray(r.value?.connectedShells)) {
      shells = r.value.connectedShells.filter((s) => s && s.connected !== false);
    } else if (!r.ok) {
      warnings.push(`capabilities 异常：${r.error}`);
    }
  }

  if (typeof deps.getAntigravityApi === "function") {
    const r = await runWithTimeout(() => deps.getAntigravityApi()?.hasCredentials?.() === true, timeoutMs, "antigravityCreds");
    if (r.ok) agyHasCreds = Boolean(r.value);
  }

  if (typeof deps.listAllSessions === "function") {
    const r = await runWithTimeout(() => deps.listAllSessions({}), timeoutMs, "listAllSessions");
    if (r.ok && Array.isArray(r.value?.hosts)) {
      sessionHosts = r.value.hosts;
    } else if (!r.ok) {
      warnings.push(`会话与模型目录查询降级：${r.error}`);
    }
  }

  const byId = new Map();
  for (const s of shells) {
    const hostId = clean(s.hostId, 80);
    if (!hostId) continue;
    const provides = Array.isArray(s.provides) ? s.provides.map((p) => clean(p?.id, 80)).filter(Boolean) : [];
    const callable = Boolean(s.callable || (hostId === "antigravity" && agyHasCreds));
    byId.set(hostId, {
      hostId,
      hostName: clean(s.hostName, 120) || hostId,
      online: true,
      callable,
      supportsCreateLive: Boolean(provides.includes("session.sendMessage") || (hostId === "antigravity" && agyHasCreds)),
      supportsVerifiedOpen: Boolean(Array.isArray(s.provides) && s.provides.some(p => p?.id === "session.open" && p.mode === "rpc" && p.endpoint)),
      supportsExistingDirect: Boolean(provides.includes("session.sendMessage")),
      supportsExistingHookInject: hostId === "antigravity",
      capabilities: Array.isArray(s.capabilities) ? s.capabilities.filter((c) => typeof c === "string") : [],
      provides,
      models: [],
      sessionCount: 0,
      source: "shell_registry",
      ...(s.updatedAt ? { updatedAt: clean(s.updatedAt, 60) } : {}),
    });
  }

  if (Array.isArray(sessionHosts)) {
    for (const h of sessionHosts) {
      const hostId = clean(h?.hostId, 80);
      if (!hostId) continue;
      const prev = byId.get(hostId);
      const seenModelKeys = new Set();
      const models = [];
      for (const m of (Array.isArray(h.models) ? h.models : [])) {
        if (!m || typeof m !== "object") continue;
        const mid = clean(m.id, 100);
        if (!mid) continue;
        const mProv = clean(m.provider, 80);
        const dedupKey = `${mProv.toLowerCase()}::${mid.toLowerCase()}`;
        if (seenModelKeys.has(dedupKey)) continue;
        seenModelKeys.add(dedupKey);
        models.push({
          id: mid,
          label: clean(m.label || m.name || mid, 140),
          ...(mProv ? { provider: mProv } : {}),
        });
      }
      const sessCount = Array.isArray(h.sessions) ? h.sessions.length : Number(h.sessionCount || 0);
      const callable = Boolean(
        prev?.callable || h.callable || h.supportsCreateLive || h.supportsExistingDirect || (hostId === "antigravity" && agyHasCreds),
      );
      byId.set(hostId, {
        hostId,
        hostName: clean(h.hostName || prev?.hostName, 120) || hostId,
        online: h.online !== false,
        callable,
        supportsCreateLive: Boolean(h.supportsCreateLive || prev?.supportsCreateLive),
        supportsVerifiedOpen: Boolean(prev?.supportsVerifiedOpen),
        supportsExistingDirect: Boolean(h.supportsExistingDirect || prev?.supportsExistingDirect),
        supportsExistingHookInject: Boolean(h.supportsExistingHookInject || prev?.supportsExistingHookInject),
        capabilities: prev?.capabilities || [],
        provides: prev?.provides || [],
        models,
        sessionCount: sessCount,
        source: clean(h.source, 40) || prev?.source || "session_relay",
        ...(clean(h.warning, 240) ? { warning: clean(h.warning, 240) } : {}),
        ...(prev?.updatedAt ? { updatedAt: prev.updatedAt } : {}),
      });
    }
  }

  const hosts = [...byId.values()].sort((a, b) => a.hostId.localeCompare(b.hostId));
  const borrowableModels = [];
  for (const h of hosts) {
    if (!h.online) continue;
    for (const m of h.models) {
      borrowableModels.push({
        hostId: h.hostId,
        hostName: h.hostName,
        id: m.id,
        label: m.label,
        ...(m.provider ? { provider: m.provider } : {}),
        callable: Boolean(h.callable || h.supportsCreateLive || h.supportsExistingDirect),
      });
    }
  }

  const status = warnings.length > 0 ? "degraded" : "ok";
  return {
    status,
    ...(warnings.length > 0 ? { degradedReason: warnings.join("；") } : {}),
    onlineHostCount: hosts.filter((h) => h.online).length,
    callableHostCount: hosts.filter((h) => h.online && h.callable).length,
    totalSessionCount: hosts.reduce((acc, h) => acc + (Number(h.sessionCount) || 0), 0),
    borrowableModelCount: borrowableModels.length,
    hosts,
    borrowableModels,
  };
}

async function buildWorkspacesSnapshot(deps, requestedWorkspaceDir, timeoutMs) {
  const warnings = [];
  let activeWorkspaceDir = "";
  let wsPayload = null;
  let overview = null;
  let rawSnaps = null;
  let pendingProposalsCount = 0;

  if (typeof deps.getActiveWorkspaceDir === "function") {
    const r = await runWithTimeout(deps.getActiveWorkspaceDir, timeoutMs, "activeWorkspaceDir");
    if (r.ok && typeof r.value === "string") activeWorkspaceDir = r.value.trim();
    else if (!r.ok) warnings.push(`activeWorkspaceDir 异常：${r.error}`);
  } else if (typeof deps.workspaceDir === "string" && deps.workspaceDir.trim()) {
    activeWorkspaceDir = deps.workspaceDir.trim();
  }

  if (typeof deps.getWorkspacesPayload === "function") {
    const r = await runWithTimeout(deps.getWorkspacesPayload, timeoutMs, "workspacesPayload");
    if (r.ok && r.value && typeof r.value === "object") {
      wsPayload = r.value;
      if (!activeWorkspaceDir && typeof r.value.activeWorkspaceDir === "string") {
        activeWorkspaceDir = r.value.activeWorkspaceDir.trim();
      }
    } else if (!r.ok) {
      warnings.push(`workspaces 列表读取降级：${r.error}`);
    }
  }

  if (typeof deps.getWorkspacesOverview === "function") {
    const r = await runWithTimeout(deps.getWorkspacesOverview, timeoutMs, "workspacesOverview");
    if (r.ok && r.value && typeof r.value === "object") {
      overview = r.value;
    } else if (!r.ok) {
      warnings.push(`workspacesOverview 读取降级：${r.error}`);
    }
  }

  if (!overview && typeof deps.getAllStateSnapshots === "function") {
    const r = await runWithTimeout(deps.getAllStateSnapshots, timeoutMs, "allStateSnapshots");
    if (r.ok && Array.isArray(r.value)) {
      rawSnaps = r.value;
    } else if (!r.ok) {
      warnings.push(`工作区快照读取降级：${r.error}`);
    }
  }

  if (overview && Array.isArray(overview.pendingMemoryProposals)) {
    pendingProposalsCount = overview.pendingMemoryProposals.length;
  } else if (typeof deps.listPendingProposals === "function") {
    const r = await runWithTimeout(deps.listPendingProposals, timeoutMs, "pendingProposals");
    if (r.ok && Array.isArray(r.value)) {
      pendingProposalsCount = r.value.filter((p) => p && p.status === "pending").length;
    } else if (!r.ok) {
      warnings.push(`待确认记忆提案读取降级：${r.error}`);
    }
  }

  const activeKey = normPathKey(activeWorkspaceDir);
  const byWs = new Map();
  const ensureItem = (dir) => {
    const cleanDir = clean(dir, 400);
    const key = normPathKey(cleanDir) || "__default__";
    if (!byWs.has(key)) {
      byWs.set(key, {
        workspaceDir: cleanDir,
        projectName: resolveHumanProjectName(cleanDir, { exoHome: deps.exoHome, fallback: "默认工作区" }),
        isActive: Boolean(activeKey && key === activeKey),
        isGitRepo: Boolean(cleanDir && existsSync(join(cleanDir, ".git"))),
        pendingDecisionCount: 0,
        snoozedDecisionCount: 0,
        inReviewTicketCount: 0,
        reviewConflictCount: 0,
        inProgressTicketCount: 0,
        openDraftsCount: 0,
        unreadHandoffCount: 0,
      });
    }
    return byWs.get(key);
  };

  if (Array.isArray(wsPayload?.workspaces)) {
    for (const w of wsPayload.workspaces) {
      if (!w || !w.workspaceDir) continue;
      const item = ensureItem(w.workspaceDir);
      if (typeof w.isActive === "boolean") item.isActive = w.isActive;
      if (typeof w.isGitRepo === "boolean") item.isGitRepo = w.isGitRepo;
      const explicitName = clean(w.projectName || w.name, 60);
      const rawBase = basename(w.workspaceDir);
      if (explicitName && explicitName !== rawBase && !isNoiseProjectLabel(explicitName)) {
        item.projectName = explicitName;
      }
    }
  }

  if (overview) {
    const needMap = new Map();
    for (const g of Array.isArray(overview.needHumanByProject) ? overview.needHumanByProject : []) {
      if (!g) continue;
      needMap.set(normPathKey(g.workspaceDir) || "__default__", g);
    }
    for (const p of Array.isArray(overview.projects) ? overview.projects : []) {
      if (!p) continue;
      const item = ensureItem(p.workspaceDir);
      const explicitName = clean(p.projectName, 60);
      const rawBase = p.workspaceDir ? basename(p.workspaceDir) : "";
      if (explicitName && explicitName !== rawBase && !isNoiseProjectLabel(explicitName)) {
        item.projectName = explicitName;
      }
      const group = needMap.get(normPathKey(p.workspaceDir) || "__default__");
      const qs = Array.isArray(group?.questions) ? group.questions : [];
      const activeQs = qs.length > 0 ? qs.filter((q) => !q?.snoozed).length : Number(p.pendingCount || 0);
      const snoozedQs = qs.filter((q) => q?.snoozed).length;
      const conflicts = Array.isArray(group?.reviewConflicts) ? group.reviewConflicts.length : 0;
      item.pendingDecisionCount = activeQs;
      item.snoozedDecisionCount = snoozedQs;
      item.inReviewTicketCount = Number(p.inReviewCount || 0);
      item.reviewConflictCount = conflicts;
      item.inProgressTicketCount = Number(p.inProgressCount || 0);
      item.openDraftsCount = Number(p.openDraftsCount || 0);
    }
  } else if (Array.isArray(rawSnaps)) {
    for (const entry of rawSnaps) {
      if (!entry?.state) continue;
      const item = ensureItem(entry.workspaceDir || entry.state.workspaceDir || "");
      const st = entry.state;
      const qs = Array.isArray(st.questions) ? st.questions : [];
      const cols = st.tickets?.columns || {};
      item.pendingDecisionCount = qs.length;
      item.inReviewTicketCount = Array.isArray(cols.inReview) ? cols.inReview.length : 0;
      item.inProgressTicketCount = Array.isArray(cols.inProgress) ? cols.inProgress.length : 0;
      item.openDraftsCount = Array.isArray(st.blueprint?.scratchpad) ? st.blueprint.scratchpad.length : 0;
      if (typeof deps.getReviewCompares === "function") {
        const rc = await runWithTimeout(() => deps.getReviewCompares(item.workspaceDir), timeoutMs, "reviewCompares");
        if (rc.ok && Array.isArray(rc.value)) {
          item.reviewConflictCount = rc.value.filter((c) => isReviewComparePending(c)).length;
        }
      }
    }
  } else if (typeof deps.getStateSnapshot === "function") {
    const sr = await runWithTimeout(
      () => deps.getStateSnapshot(requestedWorkspaceDir ? { workspaceDir: requestedWorkspaceDir } : {}),
      timeoutMs,
      "stateSnapshot",
    );
    if (sr.ok && sr.value && typeof sr.value === "object") {
      const st = sr.value;
      const wsDir = clean(st.workspaceDir || requestedWorkspaceDir || activeWorkspaceDir, 400);
      const item = ensureItem(wsDir);
      const qs = Array.isArray(st.questions) ? st.questions : [];
      const cols = st.tickets?.columns || {};
      item.pendingDecisionCount = qs.length;
      item.inReviewTicketCount = Array.isArray(cols.inReview) ? cols.inReview.length : 0;
      item.inProgressTicketCount = Array.isArray(cols.inProgress) ? cols.inProgress.length : 0;
      item.openDraftsCount = Array.isArray(st.blueprint?.scratchpad) ? st.blueprint.scratchpad.length : 0;
      if (typeof deps.getReviewCompares === "function" && item.workspaceDir) {
        const rc = await runWithTimeout(() => deps.getReviewCompares(item.workspaceDir), timeoutMs, "reviewCompares");
        if (rc.ok && Array.isArray(rc.value)) {
          item.reviewConflictCount = rc.value.filter((c) => isReviewComparePending(c)).length;
        }
      }
    } else if (!sr.ok) {
      warnings.push(`当前工作区状态读取降级：${sr.error}`);
    }
  } else if (activeWorkspaceDir) {
    ensureItem(activeWorkspaceDir);
  }

  // Strictly read-only unread handoff count (never marks notes as read)
  if (typeof deps.getUnreadHandoffs === "function") {
    for (const item of byWs.values()) {
      if (!item.workspaceDir) continue;
      const hr = await runWithTimeout(() => deps.getUnreadHandoffs(item.workspaceDir), timeoutMs, "unreadHandoffs");
      if (hr.ok && Array.isArray(hr.value)) {
        item.unreadHandoffCount = hr.value.length;
      } else if (!hr.ok) {
        warnings.push(`交接便笺读取降级：${hr.error}`);
        break;
      }
    }
  }

  const rawItems = [...byWs.values()];
  const items = filterHumanVisibleWorkspaces(rawItems, {
    exoHome: deps.exoHome,
    getDir: (it) => it.workspaceDir,
  });
  if (!activeWorkspaceDir && items.length > 0) {
    const active = items.find((i) => i.isActive) || items[0];
    activeWorkspaceDir = active.workspaceDir;
  }

  const totals = {
    pendingDecisionCount: items.reduce((a, i) => a + i.pendingDecisionCount, 0),
    snoozedDecisionCount: items.reduce((a, i) => a + i.snoozedDecisionCount, 0),
    inReviewTicketCount: items.reduce((a, i) => a + i.inReviewTicketCount, 0),
    reviewConflictCount: items.reduce((a, i) => a + i.reviewConflictCount, 0),
    pendingReviewCount: items.reduce((a, i) => a + i.inReviewTicketCount + i.reviewConflictCount, 0),
    pendingMemoryProposalCount: pendingProposalsCount,
    unreadHandoffCount: items.reduce((a, i) => a + i.unreadHandoffCount, 0),
    inProgressTicketCount: items.reduce((a, i) => a + i.inProgressTicketCount, 0),
    openDraftsCount: items.reduce((a, i) => a + i.openDraftsCount, 0),
  };

  const targetWorkspaceDir = requestedWorkspaceDir || activeWorkspaceDir || "";
  return {
    status: warnings.length > 0 ? "degraded" : "ok",
    ...(warnings.length > 0 ? { degradedReason: warnings.join("；") } : {}),
    activeWorkspaceDir: activeWorkspaceDir || null,
    targetWorkspaceDir: targetWorkspaceDir || null,
    workspaceCount: items.length,
    totals,
    items,
  };
}

function extractMobileFromState(snap) {
  const mc = snap?.mobileCompanion && typeof snap.mobileCompanion === "object" ? snap.mobileCompanion : null;
  const rc = snap?.remoteCommander && typeof snap.remoteCommander === "object" ? snap.remoteCommander : null;
  const knownDevices = Array.isArray(mc?.knownDevices)
    ? mc.knownDevices
    : (Array.isArray(rc?.knownDevices) ? rc.knownDevices : []);
  const peers = Array.isArray(snap?.remote?.mobilePeers) ? snap.remote.mobilePeers : [];
  const onlineFromDevices = knownDevices.filter((d) => d && d.online === true).length;
  const onlineFromPeers = peers.filter((p) => p && p.online !== false).length;
  const linkOnline = Boolean(
    mc?.companionLinkState?.status === "connected"
    || mc?.mobileDevice?.online
    || rc?.companionLinkState?.status === "connected"
    || rc?.mobileDevice?.online
    || snap?.remote?.mobileConnected,
  );
  const onlineDeviceCount = Math.max(onlineFromDevices, onlineFromPeers, linkOnline ? 1 : 0);
  const knownDeviceCount = Math.max(knownDevices.length, peers.length, onlineDeviceCount);
  return { online: linkOnline || onlineDeviceCount > 0, onlineDeviceCount, knownDeviceCount };
}

async function buildMobileSnapshot(deps, timeoutMs) {
  const warnings = [];
  let remote = null;
  let stateSnap = null;
  let shells = [];
  let frp = null;
  let relay = null;
  let e2eeStream = null;

  if (typeof deps.getRemoteStatus === "function") {
    const r = await runWithTimeout(deps.getRemoteStatus, timeoutMs, "remoteStatus");
    if (r.ok && r.value && typeof r.value === "object") remote = r.value;
    else if (!r.ok) warnings.push(`远程隧道状态读取降级：${r.error}`);
  }

  if (typeof deps.getFrpStatus === "function") {
    const r = await runWithTimeout(deps.getFrpStatus, timeoutMs, "frpStatus");
    if (r.ok && r.value && typeof r.value === "object") frp = r.value;
    else if (!r.ok) warnings.push(`公网 frp 状态读取降级：${r.error}`);
  }

  if (typeof deps.getMobileRelayStatus === "function") {
    const r = await runWithTimeout(deps.getMobileRelayStatus, timeoutMs, "mobileRelayStatus");
    if (r.ok && r.value && typeof r.value === "object") relay = r.value;
    else if (!r.ok) warnings.push(`公网手机中转状态读取降级：${r.error}`);
  }

  if (typeof deps.getE2eeStreamStatus === "function") {
    const r = await runWithTimeout(deps.getE2eeStreamStatus, timeoutMs, "e2eeStreamStatus");
    if (r.ok && r.value && typeof r.value === "object") e2eeStream = r.value;
    else if (!r.ok) warnings.push(`全双工实时流状态读取降级：${r.error}`);
  }

  if (typeof deps.getStateSnapshot === "function") {
    const r = await runWithTimeout(() => deps.getStateSnapshot({}), timeoutMs, "mobileStateSnapshot");
    if (r.ok && r.value && typeof r.value === "object") stateSnap = r.value;
    else if (!r.ok) warnings.push(`工作区手机切片读取降级：${r.error}`);
  }

  if (typeof deps.getConnectedShells === "function") {
    const r = await runWithTimeout(deps.getConnectedShells, timeoutMs, "mobileShells");
    if (r.ok && Array.isArray(r.value)) shells = r.value;
  }

  const fromState = extractMobileFromState(stateSnap);
  const shellOnline = shells.some((s) => {
    if (!s || s.connected === false) return false;
    const tag = `${s.hostId || ""} ${s.hostName || ""}`.toLowerCase();
    return tag.includes("shellmind") || tag.includes("mobile") || tag.includes("手机");
  });

  const relayOnlineCount = Number(relay?.onlineCount || 0);
  const streamOnlineCount = Number(e2eeStream?.connectedCount || 0);
  const online = Boolean(fromState.online || shellOnline || relayOnlineCount > 0 || streamOnlineCount > 0);
  const knownDeviceCount = Math.max(fromState.knownDeviceCount, shellOnline ? 1 : 0, Array.isArray(relay?.devices) ? relay.devices.length : 0, Array.isArray(e2eeStream?.devices) ? e2eeStream.devices.length : 0);
  const onlineDeviceCount = Math.max(fromState.onlineDeviceCount, shellOnline ? 1 : 0, relayOnlineCount, streamOnlineCount);
  const e2eeEnabled = Boolean(remote?.e2ee?.enabled);
  const keyId = clean(remote?.e2ee?.keyId, 64);
  const lanUrlCount = Array.isArray(remote?.lanUrls) ? remote.lanUrls.length : 0;
  const remoteUrlCount = Array.isArray(remote?.remoteUrls) ? remote.remoteUrls.length : 0;
  const pairingReady = Boolean(e2eeEnabled || lanUrlCount > 0 || remote?.usbUrl);
  const paired = Boolean(online || knownDeviceCount > 0);

  if (!remote && !stateSnap && shells.length === 0 && warnings.length === 0) {
    return {
      status: "unavailable",
      online: false,
      paired: false,
      pairingReady: false,
      knownDeviceCount: 0,
      onlineDeviceCount: 0,
      e2eeEnabled: false,
      keyId: "",
      discoveryPort: 0,
      lanUrlCount: 0,
      remoteUrlCount: 0,
      cloudflareRunning: false,
    };
  }

  return {
    status: warnings.length > 0 ? "degraded" : "ok",
    ...(warnings.length > 0 ? { degradedReason: warnings.join("；") } : {}),
    online,
    paired,
    pairingReady,
    knownDeviceCount,
    onlineDeviceCount,
    e2eeEnabled,
    keyId,
    discoveryPort: Number(remote?.discoveryPort || 0),
    lanUrlCount,
    remoteUrlCount,
    cloudflareRunning: Boolean(remote?.cloudflare?.running),
    frp: frp
      ? {
          enabled: Boolean(frp.config?.enabled),
          running: Boolean(frp.frpc?.running),
          installed: Boolean(frp.frpc?.installed),
          ingressListening: Boolean(frp.ingress?.listening),
          publicBaseUrl: clean(frp.config?.publicBaseUrl, 240),
          reachable: Boolean(frp.probe?.reachable),
        }
      : null,
    relay: relay
      ? {
          onlineCount: relayOnlineCount,
          pendingCommands: Number(relay.counts?.pending || 0),
          dispatchedCommands: Number(relay.counts?.dispatched || 0),
          completedCommands: Number(relay.counts?.completed || 0),
          blockedCommands: Number(relay.counts?.blocked || 0),
        }
      : null,
    e2eeStream: e2eeStream
      ? {
          path: clean(e2eeStream.path, 80) || "/api/exoskeleton/v1/e2ee/stream",
          connectedCount: streamOnlineCount,
          pendingRelayCount: Number(e2eeStream.pendingRelayCount || 0),
        }
      : null,
  };
}

async function buildPoliciesSnapshot(deps, timeoutMs) {
  const warnings = [];
  let pol = null;
  let safetyStatus = null;

  if (typeof deps.getPolicies === "function") {
    const r = await runWithTimeout(deps.getPolicies, timeoutMs, "policies");
    if (r.ok && r.value && typeof r.value === "object") pol = r.value;
    else if (!r.ok) warnings.push(`策略规则读取降级：${r.error}`);
  } else if (deps.exoHome) {
    pol = readDiskPoliciesFallback(deps.exoHome);
  }

  if (typeof deps.getSafetyStatus === "function") {
    const r = await runWithTimeout(deps.getSafetyStatus, timeoutMs, "safetyStatus");
    if (r.ok && r.value && typeof r.value === "object") safetyStatus = r.value;
    else if (!r.ok) warnings.push(`安全急停状态读取降级：${r.error}`);
  }

  if (!pol && !safetyStatus && warnings.length === 0) {
    return {
      status: "unavailable",
      activeRuleCount: 0,
      totalRuleCount: 0,
      activeRules: [],
      quietWindow: { enabled: false, currentlyActive: false, label: "", untilIso: null, heldCount: 0 },
      resourceBounds: { noExtraCost: false, confirmBeforeExternalShare: true, budgetNote: "", allowedExternalProviders: [] },
      safetyGuard: null,
      updatedAt: null,
    };
  }

  const activeRulesRaw = Array.isArray(pol?.scheduleRules) ? pol.scheduleRules.filter((r) => r && r.active !== false) : [];
  const allRulesRaw = Array.isArray(pol?.allScheduleRules) ? pol.allScheduleRules : activeRulesRaw;
  const qw = pol?.quietWindow && typeof pol.quietWindow === "object" ? pol.quietWindow : {};
  const rb = pol?.resourceBounds && typeof pol.resourceBounds === "object" ? pol.resourceBounds : {};

  return {
    status: warnings.length > 0 ? "degraded" : "ok",
    ...(warnings.length > 0 ? { degradedReason: warnings.join("；") } : {}),
    activeRuleCount: activeRulesRaw.length,
    totalRuleCount: allRulesRaw.length,
    activeRules: activeRulesRaw.slice(0, 20).map((r) => ({
      id: clean(r.id, 64),
      project: clean(r.project, 120) || "*",
      mode: clean(r.mode, 60),
      text: clean(r.text, 240),
      ...(clean(r.preferredModel, 100) ? { preferredModel: clean(r.preferredModel, 100) } : {}),
      allowAutoFallback: r.allowAutoFallback === true,
    })),
    quietWindow: {
      enabled: Boolean(qw.enabled),
      currentlyActive: Boolean(qw.currentlyActive),
      label: clean(qw.label, 140),
      untilIso: qw.untilIso || null,
      heldCount: Number(qw.heldCount ?? (Array.isArray(qw.heldAlerts) ? qw.heldAlerts.length : 0)),
    },
    resourceBounds: {
      noExtraCost: Boolean(rb.noExtraCost),
      confirmBeforeExternalShare: rb.confirmBeforeExternalShare !== false,
      budgetNote: clean(rb.budgetNote, 200),
      allowedExternalProviders: Array.isArray(rb.allowedExternalProviders) ? rb.allowedExternalProviders.slice(0, 24) : [],
    },
    safetyGuard: safetyStatus
      ? {
          halted: Boolean(safetyStatus.halted),
          budgetTripped: Boolean(safetyStatus.budgetTripped),
          executionAllowed: safetyStatus.executionAllowed !== false,
          blockReason: clean(safetyStatus.blockReason, 240),
        }
      : null,
    updatedAt: pol?.updatedAt || null,
  };
}

async function buildGitUndoSnapshot(deps, targetWorkspaceDir, timeoutMs) {
  if (typeof deps.getGitUndoStatus === "function") {
    const r = await runWithTimeout(() => deps.getGitUndoStatus(targetWorkspaceDir), timeoutMs, "gitUndo");
    if (r.ok && r.value && typeof r.value === "object") {
      const v = r.value;
      const snaps = Array.isArray(v.snapshots) ? v.snapshots : [];
      const validSnaps = snaps.filter((s) => Array.isArray(s?.files) && s.files.length > 0);
      const localSnapshotCount = Number(v.localSnapshotCount ?? snaps.length);
      const revertableSnapshotCount = Number(v.revertableSnapshotCount ?? validSnaps.length);
      const canUndo = Boolean(v.canUndo ?? v.available ?? revertableSnapshotCount > 0);
      const undoKind = clean(v.undoKind, 32) || (canUndo ? (v.isGitRepo ? "commit_revert" : "local_snapshot") : "none");
      return {
        status: v.status || "ok",
        workspaceDir: clean(v.workspaceDir || targetWorkspaceDir, 400),
        isGitRepo: Boolean(v.isGitRepo),
        backupMode: clean(v.backupMode, 32) || (v.isGitRepo ? "git" : "local_snapshot"),
        supportsLocalSnapshot: v.supportsLocalSnapshot !== false,
        available: canUndo,
        canUndo,
        undoKind,
        clean: Boolean(v.clean),
        dirtyCount: Number(v.dirtyCount || 0),
        hasHead: v.hasHead !== undefined ? Boolean(v.hasHead) : Boolean(v.isGitRepo),
        revertableCommitCount: Number(v.revertableCommitCount ?? (Array.isArray(v.commits) ? v.commits.filter((c) => c?.canRevert).length : 0)),
        localSnapshotCount,
        revertableSnapshotCount,
        latestCommit: v.latestCommit || (Array.isArray(v.commits) && v.commits[0]
          ? { shortHash: clean(v.commits[0].shortHash, 20), title: clean(v.commits[0].title, 140), at: clean(v.commits[0].at, 60), canRevert: Boolean(v.commits[0].canRevert) }
          : null),
        latestSnapshot: v.latestSnapshot || (validSnaps[0]
          ? { snapshotId: clean(validSnaps[0].snapshotId, 64), title: clean(validSnaps[0].title, 140), at: clean(validSnaps[0].at, 60), filesChanged: Number(validSnaps[0].filesChanged || 0) }
          : null),
        message: clean(v.message, 260),
      };
    }
    return {
      status: "degraded",
      workspaceDir: clean(targetWorkspaceDir, 400),
      isGitRepo: false,
      backupMode: "none",
      supportsLocalSnapshot: false,
      available: false,
      canUndo: false,
      undoKind: "none",
      clean: false,
      dirtyCount: 0,
      hasHead: false,
      revertableCommitCount: 0,
      localSnapshotCount: 0,
      revertableSnapshotCount: 0,
      latestCommit: null,
      latestSnapshot: null,
      degradedReason: r.error || "快照撤回状态查询失败",
      message: "快照撤回状态查询异常，已降级返回。",
    };
  }
  return inspectGitUndoReadOnly(targetWorkspaceDir, Math.min(timeoutMs, DEFAULT_GIT_TIMEOUT_MS), {
    exoHome: deps.exoHome,
    snapshotBaseDir: deps.snapshotBaseDir,
  });
}

function readActivePreferencesForManifest(deps, limit = 8) {
  let rawPrefs = [];
  if (typeof deps.listPreferences === "function") {
    try {
      const res = deps.listPreferences();
      rawPrefs = Array.isArray(res?.preferences) ? res.preferences : (Array.isArray(res) ? res : []);
    } catch { rawPrefs = []; }
  } else if (deps.exoHome) {
    const prefDir = join(resolve(deps.exoHome), "cortex", "preferences");
    if (existsSync(prefDir)) {
      try {
        rawPrefs = readdirSync(prefDir)
          .filter((f) => f.endsWith(".json"))
          .map((f) => {
            try { return JSON.parse(readFileSync(join(prefDir, f), "utf8")); } catch { return null; }
          })
          .filter(Boolean)
          .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      } catch { rawPrefs = []; }
    }
  }
  return rawPrefs
    .filter((p) => p && p.active !== false && (typeof p.title === "string" || (Array.isArray(p.rules) && p.rules.length > 0)))
    .slice(0, limit)
    .map((p) => {
      const fullRules = (Array.isArray(p.rules) ? p.rules : [])
        .filter((r) => typeof r === "string" && r.trim().length > 0)
        .map((r) => clean(r, 140));
      const primaryRule = fullRules[0] || clean(p.title || "", 140);
      return {
        id: clean(p.id, 64),
        title: clean(p.title || primaryRule, 64),
        rule: primaryRule,
        ...(fullRules.length > 1 ? { rules: fullRules.slice(0, 4) } : {}),
        appliesTo: Array.isArray(p.appliesTo) ? p.appliesTo.slice(0, 4).map((x) => clean(x, 32)).filter(Boolean) : ["*"],
      };
    });
}

const TEAM_SWARM_CAPABILITY_ITEM = Object.freeze({
  id: "team-swarm",
  category: "collab_decision",
  categoryLabel: "多 AI 协作与拍板",
  title: "多人多 AI 实时加密群聊协作",
  summary: "多人跨机 + 多本机 AI 实时端到端加密群聊、一键云中继部署、自动绑会话接力与 PR 协同评审。",
  example: "一键部署云中继或建群发邀请码，拉同伴与各自本机 AI 入群协同讨论与评审。",
  slotTypes: Object.freeze(["stage_tab", "widget", "tool"]),
  humanWhenToUse: "需要拉多位同事或跨电脑的多台本机 AI 进同一个加密群实时接力协作时使用。",
  whenToUse: "需要多人跨机实时加密协作、建群、自动入群绑会话或部署群中继时调用 POST /api/exoskeleton/team-swarm。",
  kitDoc: "shells/REMOTE_RELAY_KIT.md",
  toolRef: "POST /api/exoskeleton/team-swarm | GET /api/exoskeleton/team-swarm/stream | POST /api/exoskeleton/team-swarm/qq-webhook",
  actionHint: Object.freeze({ kind: "open_view", target: "team-swarm", label: "打开多人协作群" }),
  source: "builtin",
  available: true,
});

function ensureTeamSwarmInRoutingMap(rawMap) {
  const base = typeof rawMap === "string" ? rawMap.trim() : "";
  if (!base) return "【外骨骼路由】\n群聊→team-swarm";
  if (base.includes("team-swarm")) return base.length <= 250 ? base : base.slice(0, 250);
  const tag = "群聊→team-swarm";
  const extIdx = base.indexOf("\n已装→");
  if (extIdx >= 0) {
    const head = base.slice(0, extIdx);
    const tail = base.slice(extIdx);
    const joined = `${head}\n${tag}${tail}`;
    if (joined.length <= 250) return joined;
    const withTagOnly = `${head}\n${tag}`;
    return withTagOnly.length <= 250 ? withTagOnly : withTagOnly.slice(0, 250);
  }
  const appended = `${base}\n${tag}`;
  return appended.length <= 250 ? appended : appended.slice(0, 250);
}

function enrichCatalogWithTeamSwarm(catalogResult) {
  const rawItems = Array.isArray(catalogResult?.items) ? [...catalogResult.items] : [];
  const rawCats = Array.isArray(catalogResult?.categories) ? catalogResult.categories.map((c) => ({ ...c })) : [];
  const hasTeamSwarm = rawItems.some((it) => it && (it.id === "team-swarm" || it.id === "team_swarm"));
  if (!hasTeamSwarm) {
    rawItems.push({ ...TEAM_SWARM_CAPABILITY_ITEM, slotTypes: [...TEAM_SWARM_CAPABILITY_ITEM.slotTypes], actionHint: { ...TEAM_SWARM_CAPABILITY_ITEM.actionHint } });
    const collabCat = rawCats.find((c) => c && c.id === "collab_decision");
    if (collabCat) collabCat.count = Number(collabCat.count || 0) + 1;
  }
  return {
    ...catalogResult,
    categories: rawCats,
    count: rawItems.length,
    items: rawItems,
    compactRoutingMap: ensureTeamSwarmInRoutingMap(catalogResult?.compactRoutingMap),
  };
}

/**
 * Project a full Agent Manifest into a compact payload strictly under 6KB
 * so first-time MCP `exo_bus(op="manifest")` calls fit cleanly in one turn with minimal token footprint.
 */
export function buildCompactAgentManifest(fullManifest) {
  const m = fullManifest && typeof fullManifest === "object" ? fullManifest : {};
  const live = m.liveSnapshot && typeof m.liveSnapshot === "object" ? m.liveSnapshot : {};
  const cap = m.capabilities && typeof m.capabilities === "object" ? m.capabilities : {};
  const catalog = m.capabilityCatalog && typeof m.capabilityCatalog === "object" ? m.capabilityCatalog : {};
  const origin = clean(live.runtime?.origin || m.routes?.baseUrl || "", 120);

  const onlineHosts = (Array.isArray(live.hostsAndModels?.hosts) ? live.hostsAndModels.hosts : [])
    .filter((h) => h && h.online)
    .map((h) => {
      const seenMod = new Set();
      const dedupModels = [];
      for (const mod of (Array.isArray(h.models) ? h.models : [])) {
        const mid = clean(typeof mod === "string" ? mod : mod?.id, 80);
        if (!mid) continue;
        const prov = typeof mod === "object" && mod ? clean(mod.provider, 60) : "";
        const k = `${prov.toLowerCase()}::${mid.toLowerCase()}`;
        if (seenMod.has(k)) continue;
        seenMod.add(k);
        dedupModels.push(prov ? { id: mid, provider: prov } : { id: mid });
        if (dedupModels.length >= 8) break;
      }
      return {
        hostId: clean(h.hostId, 60),
        hostName: clean(h.hostName, 80),
        callable: Boolean(h.callable),
        sessionCount: Number(h.sessionCount || 0),
        models: dedupModels,
      };
    });

  const installedExtensions = (Array.isArray(cap.extensions) ? cap.extensions : []).map((e) => ({
    id: clean(e.id, 64),
    name: clean(e.name, 60),
    slotTypes: Array.isArray(e.slotTypes) && e.slotTypes.length > 0 ? e.slotTypes : [clean(e.slot, 32) || "view"],
    ...(clean(e.replacesDefaultView || e.replaces, 64) ? { replacesDefaultView: clean(e.replacesDefaultView || e.replaces, 64) } : {}),
  }));

  const detectedEcosystems = (Array.isArray(cap.detectedEcosystems) ? cap.detectedEcosystems : []).map((eco) => ({
    id: clean(eco.id || eco.pluginId, 64),
    name: clean(eco.name || eco.title, 60),
    hostKind: clean(eco.hostKind, 32) || "mcp_app",
  }));

  const wsItems = (Array.isArray(live.workspaces?.items) ? live.workspaces.items : []).slice(0, 6).map((w) => ({
    workspaceDir: clean(w.workspaceDir, 200),
    projectName: clean(w.projectName, 36),
    isActive: Boolean(w.isActive),
    isGitRepo: Boolean(w.isGitRepo),
    pendingDecisionCount: Number(w.pendingDecisionCount || 0),
    reviewConflictCount: Number(w.reviewConflictCount || 0),
  }));

  const compactItems = (Array.isArray(catalog.items) ? catalog.items : []).map((it) => ({
    id: clean(it.id, 60),
    title: clean(it.title, 48),
    category: clean(it.category, 32),
    available: it.available !== false,
    ...(it.source && it.source !== "builtin" ? { source: clean(it.source, 24) } : {}),
    ...(clean(it.replacesDefaultView, 48) ? { replacesDefaultView: clean(it.replacesDefaultView, 48) } : {}),
  }));

  const compactAssetSummary = m.assetCardsSummary && typeof m.assetCardsSummary === "object"
    ? {
        harnesses: Array.isArray(m.assetCardsSummary.harnesses)
          ? m.assetCardsSummary.harnesses.map((h) => ({ id: h.id, s: h.s, live: Boolean(h.live) }))
          : [],
        plugins: {
          count: Number(m.assetCardsSummary.plugins?.count || 0),
          drifts: Array.isArray(m.assetCardsSummary.plugins?.drifts) ? m.assetCardsSummary.plugins.drifts.slice(0, 6) : [],
        },
        ...(m.assetCardsSummary.verifiedFacts && typeof m.assetCardsSummary.verifiedFacts === "object"
          ? { verifiedFacts: m.assetCardsSummary.verifiedFacts }
          : {}),
        endpoint: m.assetCardsSummary.endpoint || ASSETS_ROUTE_PATH,
      }
    : null;

  const activePrefs = Array.isArray(live.activePreferences) ? live.activePreferences.slice(0, 8) : [];

  const payload = {
    ok: m.ok !== false,
    schemaVersion: m.schemaVersion || 1,
    name: m.name || "exoskeleton-agent-omniscience-manifest",
    version: m.version || "0.7.0",
    generatedAt: m.generatedAt || new Date().toISOString(),
    readOnly: true,
    compact: true,
    fullEndpoint: origin ? `${origin}${AGENT_MANIFEST_PATH}` : AGENT_MANIFEST_PATH,
    coreLaw: m.designContract?.coreLaw || AGENT_DESIGN_CONTRACT.coreLaw,
    compactRoutingMap: ensureTeamSwarmInRoutingMap(m.compactRoutingMap || buildCompactAgentRoutingMap({ extensions: installedExtensions })),
    kitDocs: AGENT_KIT_DOCS.map((d) => ({ id: d.id, path: d.path })),
    ...(compactAssetSummary ? { assetCardsSummary: compactAssetSummary } : {}),
    capabilityCatalog: {
      count: compactItems.length,
      items: compactItems,
    },
    liveSnapshot: {
      snapshotHealth: live.snapshotHealth || { overall: "ok", degradedSources: [], readOnly: true },
      runtime: live.runtime || { origin: origin || null, version: m.version || "0.7.0" },
      onlineHosts,
      installedExtensions,
      detectedEcosystems,
      workspaces: {
        activeWorkspaceDir: live.workspaces?.activeWorkspaceDir || null,
        targetWorkspaceDir: live.workspaces?.targetWorkspaceDir || null,
        workspaceCount: Number(live.workspaces?.workspaceCount || wsItems.length),
        totals: {
          pendingDecisionCount: Number(live.workspaces?.totals?.pendingDecisionCount || 0),
          reviewConflictCount: Number(live.workspaces?.totals?.reviewConflictCount || 0),
          unreadHandoffCount: Number(live.workspaces?.totals?.unreadHandoffCount || 0),
        },
        items: wsItems,
      },
      mobileCompanion: {
        online: Boolean(live.mobileCompanion?.online),
        paired: Boolean(live.mobileCompanion?.paired),
        onlineDeviceCount: Number(live.mobileCompanion?.onlineDeviceCount || 0),
      },
      policies: {
        activeRuleCount: Number(live.policies?.activeRuleCount || 0),
        quietActive: Boolean(live.policies?.quietWindow?.currentlyActive),
        noExtraCost: Boolean(live.policies?.resourceBounds?.noExtraCost),
        halted: Boolean(live.policies?.safetyGuard?.halted),
      },
      gitUndo: {
        workspaceDir: live.gitUndo?.workspaceDir || "",
        isGitRepo: Boolean(live.gitUndo?.isGitRepo),
        ...(live.gitUndo?.supportsLocalSnapshot ? { supportsLocalSnapshot: true } : {}),
        ...(Number(live.gitUndo?.localSnapshotCount || 0) > 0 ? { localSnapshotCount: Number(live.gitUndo.localSnapshotCount) } : {}),
        canUndo: Boolean(live.gitUndo?.canUndo),
        undoKind: live.gitUndo?.undoKind || "none",
        dirtyCount: Number(live.gitUndo?.dirtyCount || 0),
      },
      activePreferences: activePrefs,
    },
  };

  // Hard byte-size guarantee (< 6KB) even with many extensions, hosts, preferences, or workspaces
  const byteSize = () => Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES) {
    payload.capabilityCatalog.items = payload.capabilityCatalog.items.map((it) => ({ id: it.id, category: it.category }));
  }
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES && payload.liveSnapshot.workspaces.items.length > 3) {
    payload.liveSnapshot.workspaces.items = payload.liveSnapshot.workspaces.items.slice(0, 3);
  }
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES) {
    for (const h of payload.liveSnapshot.onlineHosts) {
      h.models = h.models.slice(0, 4);
    }
    payload.liveSnapshot.installedExtensions = payload.liveSnapshot.installedExtensions.slice(0, 6);
    payload.liveSnapshot.detectedEcosystems = payload.liveSnapshot.detectedEcosystems.slice(0, 4);
  }
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES) {
    delete payload.kitDocs;
    if (payload.assetCardsSummary && Array.isArray(payload.assetCardsSummary.harnesses)) {
      payload.assetCardsSummary.harnesses = payload.assetCardsSummary.harnesses.slice(0, 6);
    }
  }
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES) {
    payload.capabilityCatalog.items = payload.capabilityCatalog.items.slice(0, 12);
    payload.liveSnapshot.workspaces.items = payload.liveSnapshot.workspaces.items.slice(0, 2);
  }
  if (byteSize() > COMPACT_MANIFEST_MAX_BYTES && payload.assetCardsSummary) {
    delete payload.assetCardsSummary.harnesses;
    delete payload.assetCardsSummary.endpoint;
  }
  return payload;
}

/**
 * Build the complete read-only Agent Omniscience Manifest.
 * Pass `{ compact: true }` to receive the <22KB compact projection.
 * Strictly zero side effects; any failing single live source degrades gracefully without failing the whole manifest.
 */
export async function buildAgentManifest(deps = {}) {
  const timeoutMs = typeof deps.sourceTimeoutMs === "number" && deps.sourceTimeoutMs > 0
    ? Math.floor(deps.sourceTimeoutMs)
    : DEFAULT_SOURCE_TIMEOUT_MS;
  const requestedWorkspaceDir = typeof deps.workspaceDir === "string" && deps.workspaceDir.trim()
    ? deps.workspaceDir.trim()
    : "";

  let origin = "";
  if (typeof deps.getOrigin === "function") {
    try { origin = String(deps.getOrigin() || "").trim(); } catch { origin = ""; }
  } else if (typeof deps.origin === "string") {
    origin = deps.origin.trim();
  }

  const version = typeof deps.version === "string" && deps.version.trim() ? deps.version.trim() : "0.7.0";
  const generatedAt = new Date().toISOString();

  // Query independent sections in parallel; workspaces first resolves targetWorkspaceDir for gitUndo
  const [capabilities, hostsAndModels, workspaces, mobileCompanion, policies] = await Promise.all([
    buildCapabilitiesSection(deps, timeoutMs),
    buildHostsAndModelsSnapshot(deps, timeoutMs),
    buildWorkspacesSnapshot(deps, requestedWorkspaceDir, timeoutMs),
    buildMobileSnapshot(deps, timeoutMs),
    buildPoliciesSnapshot(deps, timeoutMs),
  ]);

  const gitTargetWs = requestedWorkspaceDir || workspaces.targetWorkspaceDir || workspaces.activeWorkspaceDir || "";
  const gitUndo = await buildGitUndoSnapshot(deps, gitTargetWs, timeoutMs);
  const activePreferences = readActivePreferencesForManifest(deps, 8);

  let webAiStatus = null;
  if (typeof deps.getWebAiStatus === "function") {
    const wr = await runWithTimeout(deps.getWebAiStatus, timeoutMs, "webAiStatus");
    if (wr.ok && wr.value && typeof wr.value === "object") webAiStatus = wr.value;
  }

  let assetCardsSummary = null;
  let assetCardsDegraded = false;
  if (typeof deps.getAssetCardsSummary === "function") {
    const ar = await runWithTimeout(deps.getAssetCardsSummary, timeoutMs, "assetCardsSummary");
    if (ar.ok && ar.value && typeof ar.value === "object") {
      assetCardsSummary = ar.value.harnesses && ar.value.projectsAndPlugins
        ? buildCompactAssetSummary(ar.value)
        : ar.value;
    } else if (!ar.ok) {
      assetCardsDegraded = true;
    }
  } else if (deps.exoHome) {
    assetCardsSummary = readCachedCompactAssetSummary(deps.exoHome);
  }

  const capReg = await loadLatestCapabilityRegistry({
    modulePath: deps.capabilityRegistryPath,
    hotReload: deps.hotReload,
  }).catch(() => ({ buildCapabilityCatalog, buildCompactAgentRoutingMap }));
  const buildCatalogFn = typeof capReg?.buildCapabilityCatalog === "function"
    ? capReg.buildCapabilityCatalog
    : buildCapabilityCatalog;
  const buildRoutingMapFn = typeof capReg?.buildCompactAgentRoutingMap === "function"
    ? capReg.buildCompactAgentRoutingMap
    : buildCompactAgentRoutingMap;

  const catalogResult = enrichCatalogWithTeamSwarm(buildCatalogFn({
    getExtensions: () => ({
      extensions: capabilities.extensions,
      detectedEcosystems: Array.isArray(capabilities.detectedEcosystems) ? capabilities.detectedEcosystems : [],
    }),
    ...(webAiStatus ? { webAiStatus } : {}),
    ...(gitTargetWs ? { workspaceDir: gitTargetWs } : {}),
  }));
  const compactRoutingMap = ensureTeamSwarmInRoutingMap(catalogResult.compactRoutingMap || buildRoutingMapFn({ extensions: capabilities.extensions }));

  const degradedSources = [];
  if (capabilities.status === "degraded") degradedSources.push("capabilities");
  if (hostsAndModels.status === "degraded") degradedSources.push("hostsAndModels");
  if (workspaces.status === "degraded") degradedSources.push("workspaces");
  if (mobileCompanion.status === "degraded") degradedSources.push("mobileCompanion");
  if (policies.status === "degraded") degradedSources.push("policies");
  if (gitUndo.status === "degraded") degradedSources.push("gitUndo");
  if (assetCardsDegraded) degradedSources.push("assetCards");

  const fullManifest = {
    ok: true,
    schemaVersion: 1,
    name: "exoskeleton-agent-omniscience-manifest",
    version,
    generatedAt,
    readOnly: true,
    compactRoutingMap,
    kitDocs: AGENT_KIT_DOCS.map((d) => ({ ...d })),
    ...(assetCardsSummary ? { assetCardsSummary } : {}),
    capabilityCatalog: {
      categories: catalogResult.categories,
      count: catalogResult.count,
      items: catalogResult.items,
      ...(catalogResult.webAiSummary ? { webAiSummary: catalogResult.webAiSummary } : {}),
    },
    designContract: AGENT_DESIGN_CONTRACT,
    primitives: AGENT_PRIMITIVES_CATALOG,
    capabilities,
    liveSnapshot: {
      snapshotHealth: {
        overall: degradedSources.length > 0 ? "degraded" : "ok",
        degradedSources,
        readOnly: true,
      },
      runtime: {
        origin: origin || null,
        version,
        ...(typeof deps.getPort === "function" ? { port: Number(deps.getPort() || 0) } : {}),
        ...(typeof deps.startedAtMs === "number" ? { uptimeSec: Math.max(0, Math.round((Date.now() - deps.startedAtMs) / 100) / 10) } : {}),
      },
      hostsAndModels,
      workspaces,
      mobileCompanion,
      policies,
      gitUndo,
      activePreferences,
    },
    routes: buildRoutesWithOrigin(origin),
  };

  return deps.compact === true ? buildCompactAgentManifest(fullManifest) : fullManifest;
}

/**
 * Mount `GET /api/exoskeleton/agent/manifest` onto a WebServer adapter.
 */
export function mountAgentManifestRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountAgentManifestRoutes requires WebServer.register()");
  }
  const checkAccess = typeof opts.checkAccess === "function"
    ? opts.checkAccess
    : () => ({ ok: true, status: 200, error: "" });
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;
  const resolveWorkspace = typeof opts.resolveWorkspace === "function" ? opts.resolveWorkspace : null;
  const resolveExplicitWorkspace = typeof opts.resolveExplicitWorkspace === "function" ? opts.resolveExplicitWorkspace : null;

  const manifestHandler = async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) {
        sendJson(res, gate.status || 403, { ok: false, error: gate.error || "Forbidden" });
        return;
      }
      const method = String(req.method || "GET").toUpperCase();
      if (method !== "GET") {
        res.setHeader?.("allow", "GET");
        sendJson(res, 405, { ok: false, error: `仅支持 GET，不支持 ${method}` });
        return;
      }

      let explicitWs = "";
      let compact = false;
      try {
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        explicitWs = sp.get("workspaceDir")?.trim() || "";
        const compactRaw = (sp.get("compact") || "").trim().toLowerCase();
        const fullRaw = (sp.get("full") || "").trim().toLowerCase();
        const wantFull = fullRaw === "1" || fullRaw === "true" || fullRaw === "yes";
        compact = !wantFull && (compactRaw === "1" || compactRaw === "true" || compactRaw === "yes");
      } catch {
        explicitWs = "";
        compact = false;
      }

      let resolvedWs = explicitWs;
      if (explicitWs) {
        try {
          if (resolveExplicitWorkspace) {
            resolvedWs = String(resolveExplicitWorkspace(explicitWs) || explicitWs);
          } else if (resolveWorkspace) {
            const wsRes = await resolveWorkspace({ workspaceDir: explicitWs });
            if (!wsRes || wsRes.ok === false) {
              sendJson(res, wsRes?.status || 400, {
                ok: false,
                reason: wsRes?.reason || "invalid_workspace",
                error: wsRes?.error || `无法解析目标工作区：${explicitWs}`,
              });
              return;
            }
            resolvedWs = String(wsRes.workspaceDir || explicitWs);
          }
        } catch (err) {
          sendJson(res, err?.status || 400, {
            ok: false,
            reason: err?.reason || "invalid_workspace",
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }
      }

      const manifest = await buildAgentManifest({
        ...opts,
        ...(resolvedWs ? { workspaceDir: resolvedWs } : {}),
        ...(compact ? { compact: true } : {}),
      });
      sendJson(res, 200, manifest);
  };

  const disposeRoute = webServer.register({
    kind: "exact",
    path: AGENT_MANIFEST_PATH,
    auth: "anonymous",
    handler: manifestHandler,
  });
  const disposeAliasRoute = webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/manifest",
    auth: "anonymous",
    handler: manifestHandler,
  });

  return {
    buildManifest: (overrides = {}) => buildAgentManifest({ ...opts, ...overrides }),
    dispose() {
      try { disposeRoute?.(); } catch { /* ignore */ }
      try { disposeAliasRoute?.(); } catch { /* ignore */ }
    },
  };
}
