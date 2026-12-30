/**
 * Unified Human & Agent Capability Registry (`daemon/capability-registry.mjs`).
 *
 * Single Source of Truth powering both:
 *  - Human "+ 装配模块" Capability Toolbox (`GET /api/exoskeleton/capabilities/catalog`)
 *  - Agent Omniscience Manifest (`capabilityCatalog` + `compactRoutingMap` <= 250 chars)
 *
 * Merges all built-in Exoskeleton capabilities with dynamically registered open extensions
 * (`getExtensions`) and browser Web-AI bridge status (`getWebAiStatus`), keeping vendor/model
 * neutrality and honest plain-language descriptions.
 *
 * Pure Node ESM, zero external dependencies.
 */

import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import { createHotModuleLoader, isHotReloadableDir } from "./live-hot-loader.mjs";

const CAPABILITY_REGISTRY_FILE = fileURLToPath(import.meta.url);
const CAPABILITY_REGISTRY_DIR = dirname(CAPABILITY_REGISTRY_FILE);

export const CAPABILITY_CATEGORIES = Object.freeze([
  Object.freeze({
    id: "collab_decision",
    label: "多 AI 协作与拍板",
    summary: "异构双模型盲审分歧对照、活蓝图推进与跨软件原会话直聊。",
  }),
  Object.freeze({
    id: "files_preview",
    label: "文件安全与沙盒预览",
    summary: "多类型成品预览、沙盒效果并排演示、普通文件夹无损快照与人类手改防覆盖守卫。",
  }),
  Object.freeze({
    id: "mobile_remote",
    label: "随身手机与远程",
    summary: "手机 ShellMind 扫码协同、电脑文件与 PDF 推送直看、公网加密中转与 USB 副屏点亮。",
  }),
  Object.freeze({
    id: "memory_workflow",
    label: "记忆、搭子与工作流",
    summary: "三轨纯文本记忆与配方召回、循环留底调优流程、论文去 AI 味教具与消费预算看守。",
  }),
  Object.freeze({
    id: "extensions_eco",
    label: "开放扩展与网页 AI 桥接",
    summary: "第三方扩展大屏标签/随行卡/AI 工具平权挂载、原样承载专业生态与浏览器网页 AI 桥接。",
  }),
]);

const CATEGORY_LABEL_MAP = new Map(CAPABILITY_CATEGORIES.map((c) => [c.id, c.label]));
const VALID_SLOT_TYPES = new Set(["widget", "stage_tab", "tool"]);

const clean = (value, max = 320) => {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function freezeCap(entry) {
  const categoryLabel = CATEGORY_LABEL_MAP.get(entry.category) || entry.categoryLabel || entry.category;
  return Object.freeze({
    ...entry,
    categoryLabel,
    slotTypes: Object.freeze([...entry.slotTypes]),
    actionHint: Object.freeze({ ...(entry.actionHint || {}) }),
  });
}

export const BUILTIN_CAPABILITY_REGISTRY = Object.freeze([
  // 1. collab_decision
  freezeCap({
    id: "dual_blind_review",
    category: "collab_decision",
    title: "多 AI 交叉核对",
    summary: "请两位 AI 独立核查同一材料，有分歧再并排给你拍板。",
    example: "发版或改架构前并发请两个不同模型做盲审，并在宽屏对比台边试玩效果边追问原会话。",
    slotTypes: ["stage_tab", "widget", "tool"],
    humanWhenToUse: "重要方案定稿、改完关键代码或发布前，想请两位不同 AI 各自独立把关再拍板时开启。",
    whenToUse: "方案定稿、代码改动或重要文稿需要防回音壁交叉复核时，调用 review_dispatch 发起异构并发盲审。",
    kitDoc: "shells/BLUEPRINT_KIT.md",
    toolRef: 'exo_organ(op="review_dispatch") | POST /api/exoskeleton/review/dispatch',
    actionHint: { kind: "assemble_widget", target: "decisions", label: "装配待拍板卡" },
  }),
  freezeCap({
    id: "living_blueprint",
    category: "collab_decision",
    title: "方案与草稿本",
    summary: "主线方案与临时想法分开管，随时单条采纳或撤回。",
    example: "多轮迭代中边修主线节点边记灵感草稿，修订正文绝不误删未处理草稿。",
    slotTypes: ["stage_tab", "tool"],
    humanWhenToUse: "推进多阶段研发或长线写作，需要一边推进主线目标、一边随时记下临时想法不弄乱正稿时打开。",
    whenToUse: "开启多阶段研发或长线写作任务，需要维护主线节点、草稿与独立验收工单时使用 wb_plan / wb_ticket。",
    kitDoc: "shells/BLUEPRINT_KIT.md",
    toolRef: 'exo_organ(op="call", organId="wb_plan") | GET /api/workbench-v2/state',
    actionHint: { kind: "open_view", target: "blueprint", label: "打开项目蓝图" },
  }),
  freezeCap({
    id: "cross_host_relay",
    category: "collab_decision",
    title: "本机在线会话",
    summary: "一眼看全本机各 AI 软件的进度，直接留信或借模型。",
    example: "在分歧对比台点击原会话直钻，把追问直接送进对应桌面 AI 软件的原对话窗口。",
    slotTypes: ["tool"],
    humanWhenToUse: "电脑上同时开着多款 AI 软件，想直接看它们各自的对话进度或顺手借另一款软件里的模型帮忙时使用。",
    whenToUse: "需要查看本机其他在线 AI 软件会话、跨宿主借用特定模型或给原会话发消息时使用 sessions / send_session。",
    kitDoc: "shells/ADAPTER_KIT.md",
    toolRef: 'exo_bus(op="send_session") | POST /api/exoskeleton/sessions/send',
    actionHint: { kind: "open_panel", target: "sessions", label: "查看在线会话" },
  }),
  freezeCap({
    id: "handoff_pack",
    category: "collab_decision",
    title: "复制进度摘要",
    summary: "一键生成脱敏改动摘要发给其他 AI，或跨项目留便笺。",
    example: "排查棘手故障时一键生成脱敏交接包复制给任意外部 AI，或提醒另一窗口注意事项。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "阶段完工想把干净改动打包发给其他 AI 查问题，或想给另一个正在忙的项目留张便笺提醒时使用。",
    whenToUse: "大阶段完工要交给外部 AI 复核查错，或跨项目传递提醒且不能干扰对方编辑文件时使用 handoff_pack / handoff。",
    kitDoc: "shells/BLUEPRINT_KIT.md",
    toolRef: 'exo_bus(op="handoff_pack") | GET /api/exoskeleton/handoff/pack',
    actionHint: { kind: "trigger_action", target: "handoff_pack", label: "生成交接包" },
  }),
  freezeCap({
    id: "team-swarm",
    category: "collab_decision",
    title: "多人跨机群",
    summary: "拉同事和跨电脑 AI 进加密群，日常闲聊不耗额度。",
    example: "和同门一起开发时建加密协作群或接入外部 IM 桥，随时 @ 队友电脑上的 AI 接力与交叉验收 PR。",
    slotTypes: ["stage_tab", "widget", "tool"],
    humanWhenToUse: "需要拉多位同事或跨电脑的多台本机 AI 进同一个加密群实时接力协作时使用。",
    whenToUse: "需要多人跨机实时加密协作、建群、私密群升级共享、自动入群绑会话或部署统一云节点时调用 POST /api/exoskeleton/team-swarm。",
    kitDoc: "shells/REMOTE_RELAY_KIT.md",
    toolRef: "POST /api/exoskeleton/team-swarm | GET /api/exoskeleton/team-swarm/stream | GET /api/exoskeleton/im-bridges",
    actionHint: { kind: "open_view", target: "team-swarm", label: "打开多人协作群" },
  }),

  // 2. files_preview
  freezeCap({
    id: "sandbox_preview",
    category: "files_preview",
    title: "成品预览画板",
    summary: "直接看网页、图集、PDF 与表格，支持两版并排试玩。",
    example: "把两个模型生成的界面原型绑定为预览版本，在同一宽屏里左右上手试玩再拍板。",
    slotTypes: ["stage_tab", "widget", "tool"],
    humanWhenToUse: "AI 做出了网页原型、图表、文档或两套视觉方案，想直接上手试玩并排看效果再验收时打开。",
    whenToUse: "产出网页原型、图表、文档或双方案视觉对比成品需要直观展示与验收时使用 preview。",
    kitDoc: "shells/EXTENSION_KIT.md",
    toolRef: 'exo_exec(op="preview") | POST /api/workbench-v2/tool',
    actionHint: { kind: "open_view", target: "preview", label: "打开预览画板" },
  }),
  freezeCap({
    id: "safe_snapshots",
    category: "files_preview",
    title: "备份与恢复",
    summary: "普通文件夹改前自动留底，改乱了一键退回上一版。",
    example: "修改毕业论文或本地配置前自动拍一份改前快照，改乱了一键退回改前原件。",
    slotTypes: ["stage_tab", "widget", "tool"],
    humanWhenToUse: "修改论文、配置文件或普通文件夹里的重要资料前，怕改乱想随时一键退回原件时用它留底。",
    whenToUse: "修改普通文件夹中的重要文档前先调 undo/snapshot 留底；需要回退改动时调 undo/revert。",
    kitDoc: "shells/WORKFLOW_KIT.md",
    toolRef: "POST /api/exoskeleton/undo/snapshot | POST /api/exoskeleton/undo/revert",
    actionHint: { kind: "assemble_widget", target: "snapshots", label: "装配改前快照" },
  }),
  freezeCap({
    id: "artifact_guard",
    category: "files_preview",
    title: "防手改被覆盖",
    summary: "发现你亲手改过的文件，自动拦住后台覆盖提醒回读。",
    example: "你刚亲手润色完一版文稿，后台助手尝试写入旧版本时会被守卫拦下要求先回读合并。",
    slotTypes: ["tool"],
    humanWhenToUse: "你和多位 AI 交替修改同一份关键稿件或成品，担心后台自动写入把你亲手改过的内容冲掉时启用。",
    whenToUse: "多人或多代理反复编辑同一关键文稿/成品时，登记 artifact_track 并在写前校验 artifact_check。",
    kitDoc: "shells/WORKFLOW_KIT.md",
    toolRef: 'exo_exec(op="artifact_check") | POST /api/exoskeleton/artifact/check',
    actionHint: { kind: "trigger_action", target: "artifact_guard", label: "查看守卫说明" },
  }),

  // 3. mobile_remote
  freezeCap({
    id: "mobile_companion",
    category: "mobile_remote",
    title: "手机扫码连电脑",
    summary: "扫码连上 ShellMind，随时在手机上看群聊、点确认。",
    example: "离开工位时用手机查看电脑群聊进展、点选拍板选项，或让手机后台查取件码与行程。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "离开电脑前想把手机连上，方便出门随时看进展、手机点拍板，或让手机后台顺手帮忙查东西时打开。",
    whenToUse: "用户询问手机连接状态、要生成扫码配对码，或需借助手机后台执行查询时使用 mobile_status / mobile_pair / mobile。",
    kitDoc: "shells/REMOTE_RELAY_KIT.md",
    toolRef: 'exo_exec(op="mobile_pair") | GET /api/exoskeleton/mobile/status',
    actionHint: { kind: "open_panel", target: "mobile_pair", label: "连接手机" },
  }),
  freezeCap({
    id: "mobile_file_push",
    category: "mobile_remote",
    title: "手机看电脑文件",
    summary: "把电脑近期图片、PDF 和文档加密传给手机全屏看。",
    example: "在电脑导出论文配图或 PDF 报告后，一键推到手机上躺着细看。",
    slotTypes: ["tool"],
    humanWhenToUse: "电脑刚导出论文配图、PDF 报告或表格，想立刻传到手机上随身翻看时使用。",
    whenToUse: "用户想在手机上查阅电脑近期生成的图片、PDF、文档或表格时使用 list_files。",
    kitDoc: "shells/REMOTE_RELAY_KIT.md",
    toolRef: 'exo_exec(op="list_files") | GET /api/exoskeleton/mobile/files/recent',
    actionHint: { kind: "open_panel", target: "mobile_files", label: "电脑文件推手机" },
  }),
  freezeCap({
    id: "remote_e2ee_relay",
    category: "mobile_remote",
    title: "出门远程连电脑",
    summary: "出门用 4G/5G 加密连回家，也支持插线唤醒手机副屏。",
    example: "外出用 4G 加密中转遥控家里电脑继续跑任务，或在没连 Wi-Fi 时插线点亮手机副屏。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "外出用 4G/5G 也要加密连回家里电脑，或身边没 Wi-Fi 时插上数据线一键唤醒手机后台副屏时打开。",
    whenToUse: "检查公网加密中转状态、经公网向手机发指令，或通过 USB 点亮手机后台副屏时使用 frp_status / mobile_relay / usb_ignite。",
    kitDoc: "shells/REMOTE_RELAY_KIT.md",
    toolRef: 'exo_bus(op="frp_status") | POST /api/exoskeleton/mobile/usb-ignite',
    actionHint: { kind: "open_panel", target: "remote_relay", label: "远程连接设置" },
  }),

  // 4. memory_workflow
  freezeCap({
    id: "exocortex_memory",
    category: "memory_workflow",
    title: "记忆与习惯",
    summary: "跨 AI 共享你的习惯与经验，直接说「照上次来」。",
    example: "说「照上次的风格做一份新汇报」，自动沿用排版习惯并提醒确认本次新主题和日期。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "希望所有 AI 都记住你的写作口味与协作规矩，下次直接说「照上次的来」又不串用旧数据时装配。",
    whenToUse: "用户提到「照上次来」、要求记住长期偏好、沉淀经验或检索历史踩坑记录时使用 exo_memory。",
    kitDoc: "shells/WORKFLOW_KIT.md",
    toolRef: 'exo_memory(op="recall_recipe") | POST /api/exoskeleton/memory/recall-recipe',
    actionHint: { kind: "assemble_widget", target: "persona_notes", label: "装配习惯与记忆" },
  }),
  freezeCap({
    id: "workflow_loop",
    category: "memory_workflow",
    title: "循环微调流程",
    summary: "适合改论文、调参数，每轮改前自动留档随时可退。",
    example: "连续调 5 轮滤波器参数或文稿润色，每轮都有原件备份和清晰人类确认点。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "做需要反复试错微调的事（改论文、调音场、调硬件参数），希望每轮改前自动留底、调偏能秒退时装配。",
    whenToUse: "遇到反复调参、多轮迭代改稿或需要每轮自动留底回滚的闭环任务时调用 workflow-loop。",
    kitDoc: "shells/WORKFLOW_KIT.md",
    toolRef: 'exo_organ(op="call", organId="workflow-loop") | POST /api/exoskeleton/organ/call',
    actionHint: { kind: "assemble_widget", target: "workflow_loop", label: "装配循环调优" },
  }),
  freezeCap({
    id: "academic_writing_kit",
    category: "memory_workflow",
    title: "论文去 AI 味",
    summary: "离线自查套话与翻译腔，把论文讲稿改得更自然。",
    example: "粘贴论文引言或答辩讲稿，免联网秒测 AI 套话并按教具逐句改成自然学术表达。",
    slotTypes: ["widget", "stage_tab", "tool"],
    humanWhenToUse: "写毕业论文、中期报告或答辩讲稿，想离线自查套话与翻译腔、把文字改得更自然克制时使用。",
    whenToUse: "用户润色论文、中期报告、答辩讲稿或要求去除 AI 写作腔时读取 shells/ACADEMIC_WRITING_KIT.md 并调 check-slop。",
    kitDoc: "shells/ACADEMIC_WRITING_KIT.md",
    toolRef: "GET /api/exoskeleton/desktop/kits | POST /api/exoskeleton/desktop/kits/check-slop",
    actionHint: { kind: "assemble_widget", target: "academic_kit", label: "装配论文教具" },
  }),
  freezeCap({
    id: "policy_budget_guard",
    category: "memory_workflow",
    title: "预算与免打扰",
    summary: "设每日消费红线与专注免打扰时段，防止悄悄花钱。",
    example: "设置「别额外花钱」「开两小时免打扰」或给自主巡航搭子设每日零花钱消费上限。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "需要限制每日零花钱消费上限、禁止偷偷产生额外费用，或开启一段免打扰专注时间时装配。",
    whenToUse: "用户设定预算上限、禁止额外花钱、开启免打扰时段，或调用外部付费/外发操作前须走 set_policy / check_policy。",
    kitDoc: "shells/BLUEPRINT_KIT.md",
    toolRef: 'exo_bus(op="set_policy") | POST /api/exoskeleton/policies',
    actionHint: { kind: "assemble_widget", target: "budget_guard", label: "装配预算看守" },
  }),
  freezeCap({
    id: "space_recipes",
    category: "memory_workflow",
    title: "新建独立空间",
    summary: "不绑代码目录也能新建空间，各项目工具栏互不干扰。",
    example: "代码项目挂蓝图与快照，搭子空间只留纯净群聊配巡航小窗与预算看守，互不干扰。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "想新建一个不绑代码目录的生活/养搭子空间，或给不同项目各配一套互不打扰的工具栏时打开。",
    whenToUse: "新建项目/话题空间、切换空间起手式配方、钉住或收起某空间的积木与视图时调用 /api/exoskeleton/spaces。",
    kitDoc: "shells/EXTENSION_KIT.md",
    toolRef: "GET /api/exoskeleton/spaces | POST /api/exoskeleton/spaces/recipe",
    actionHint: { kind: "open_panel", target: "create_space", label: "新建或调整空间" },
  }),

  // 5. extensions_eco
  freezeCap({
    id: "open_extension_slots",
    category: "extensions_eco",
    title: "扩展与专业工具",
    summary: "把 ChemSmith 或本地网页工具直接挂进工作台一起用。",
    example: "一键挂入本机 ChemSmith 化学画板、自研本地项目管理界面，或按教具现场生成风格一致的微扩展。",
    slotTypes: ["stage_tab", "widget", "tool"],
    humanWhenToUse: "想把电脑上已装的专业画板、自研本地网页工具挂进主舞台一起用，或替换默认视图时打开。",
    whenToUse: "用户要挂入第三方 Web 工具、ChemSmith 等专业生态、替代默认视图，或需按教具编写单文件微扩展时读取 shells/EXTENSION_KIT.md 并调 register_extension。",
    kitDoc: "shells/EXTENSION_KIT.md",
    toolRef: 'exo_organ(op="register_extension") | POST /api/exoskeleton/extensions',
    actionHint: { kind: "open_view", target: "extensions", label: "管理开放扩展" },
  }),
  freezeCap({
    id: "browser_web_ai_bridge",
    category: "extensions_eco",
    title: "连接网页版 AI",
    summary: "不用 API Key，直接复用浏览器里已登录的网页 AI。",
    example: "电脑只登录了网页版 ChatGPT / DeepSeek / Claude / Kimi / 通义千问，一键桥接进群参与协作，遇登录或验证码自动交由人工亲手完成。",
    slotTypes: ["widget", "tool"],
    humanWhenToUse: "不想折腾接口密钥，只想把浏览器里已经登好的网页版 AI 直接拉进群聊和双模型评审时点击接入。",
    whenToUse: "用户没有 API Key 但想把已登录的网页版 AI 拉进外骨骼群聊或双模型盲审时，查询 /api/exoskeleton/web-ai/status 或发起连接。",
    kitDoc: "shells/ADAPTER_KIT.md",
    toolRef: "GET /api/exoskeleton/web-ai/status | POST /api/exoskeleton/web-ai/connect",
    actionHint: { kind: "open_panel", target: "web_ai_bridge", label: "连接网页版 AI" },
  }),
]);

function normalizeSlotTypesFromExtension(ext) {
  const out = new Set();
  if (Array.isArray(ext?.slotTypes)) {
    for (const raw of ext.slotTypes) {
      const s = String(raw || "").trim().toLowerCase();
      if (s === "stage_tab" || s === "view") out.add("stage_tab");
      else if (s === "widget" || s === "side_widget" || s === "panel_widget") out.add("widget");
      else if (s === "tool" || s === "ai_tool" || s === "organ") out.add("tool");
    }
  }
  const single = String(ext?.slot || "").trim().toLowerCase();
  if (single === "view" || single === "stage_tab") out.add("stage_tab");
  else if (single === "panel_widget" || single === "widget" || single === "side_widget") out.add("widget");
  else if (single === "organ" || single === "tool" || single === "ai_tool") out.add("tool");

  if (out.size === 0) out.add("stage_tab");
  return [...out];
}

function mapExtensionToCatalogEntry(ext) {
  const extId = clean(ext?.id || ext?.extensionId, 64);
  if (!extId) return null;
  const name = clean(ext.name || ext.title, 120) || extId;
  const slotTypes = normalizeSlotTypesFromExtension(ext);
  const replaces = clean(ext.replacesDefaultView || ext.replaces, 64);
  const hostKind = clean(ext.hostKind, 32) || (ext.endpoint && !ext.url ? "local_rpc" : "local_web");
  const summary = clean(ext.description || ext.summary, 280)
    || `已挂载的开放扩展「${name}」（支持 ${slotTypes.join(" / ")}）。`;
  const whenToUse = clean(ext.whenToUse, 320)
    || (replaces
      ? `需要替代内置「${replaces}」视图或调用「${name}」专项能力时使用。`
      : `需要使用已挂载扩展「${name}」的专项视图或工具能力时触发。`);
  const kitDoc = clean(ext.kitDoc, 160) || "shells/EXTENSION_KIT.md";
  const toolRef = ext.endpoint
    ? `exo_organ(op="call", organId="${extId}") | ${clean(ext.endpoint, 160)}`
    : `GET /api/exoskeleton/extensions/view?id=${encodeURIComponent(extId)}`;
  const primarySlot = slotTypes.includes("stage_tab")
    ? "stage_tab"
    : (slotTypes.includes("widget") ? "widget" : "tool");

  const viewNameMap = { blueprint: "蓝图视图", preview: "成果预览", progress: "进度视图" };
  const friendlyReplace = viewNameMap[replaces] || replaces;
  const humanWhenToUse = clean(ext.humanWhenToUse, 280)
    || (friendlyReplace
      ? `想用「${name}」替代当前空间的${friendlyReplace}，或在主舞台直接使用它时打开。`
      : `想在当前空间直接打开或配合「${name}」处理专项任务时使用。`);

  return {
    id: `ext:${extId}`,
    extensionId: extId,
    category: "extensions_eco",
    categoryLabel: CATEGORY_LABEL_MAP.get("extensions_eco"),
    title: name,
    summary,
    example: clean(ext.example, 200) || `在当前空间打开或装配「${name}」直接使用。`,
    slotTypes,
    humanWhenToUse,
    whenToUse,
    kitDoc,
    toolRef,
    actionHint: primarySlot === "stage_tab"
      ? { kind: "open_extension_view", target: extId, label: `打开 ${name}` }
      : (primarySlot === "widget"
        ? { kind: "assemble_widget", target: `ext:${extId}`, label: `装配 ${name}` }
        : { kind: "call_organ", target: extId, label: `调用 ${name}` }),
    source: "extension",
    available: ext.enabled !== false,
    installed: true,
    hostKind,
    ...(replaces ? { replacesDefaultView: replaces } : {}),
    ...(Array.isArray(ext.boundWorkspaces) ? { boundWorkspaces: ext.boundWorkspaces } : {}),
    ...(clean(ext.url, 400) ? { url: clean(ext.url, 400) } : {}),
    ...(clean(ext.endpoint, 400) ? { endpoint: clean(ext.endpoint, 400) } : {}),
  };
}

function mapDetectedEcosystemToCatalogEntry(eco) {
  const ecoId = clean(eco?.id || eco?.extensionId || eco?.pluginId, 64);
  if (!ecoId) return null;
  const name = clean(eco.name || eco.title, 120) || ecoId;
  const slotTypes = normalizeSlotTypesFromExtension(eco);
  return {
    id: `eco:${ecoId}`,
    ecosystemId: ecoId,
    category: "extensions_eco",
    categoryLabel: CATEGORY_LABEL_MAP.get("extensions_eco"),
    title: name,
    summary: clean(eco.description || eco.summary, 280) || `已在本机检测到兼容专业生态「${name}」，可一键原样挂载。`,
    example: clean(eco.example, 200) || `一键挂载「${name}」到当前空间，完整保留原生专业能力并叠加群聊与快照。`,
    slotTypes,
    humanWhenToUse: clean(eco.humanWhenToUse, 280) || `电脑已装好「${name}」，想直接在外骨骼主舞台里原样打开并与群聊、快照一起使用时一键挂载。`,
    whenToUse: clean(eco.whenToUse, 320) || `本机已安装「${name}」，涉及对应专业画板或生态任务时建议挂载并原样调用。`,
    kitDoc: clean(eco.kitDoc, 160) || "shells/EXTENSION_KIT.md",
    toolRef: `POST /api/exoskeleton/extensions (mount ${ecoId})`,
    actionHint: { kind: "mount_ecosystem", target: ecoId, label: `一键挂载 ${name}` },
    source: "detected_ecosystem",
    available: true,
    installed: false,
    hostKind: clean(eco.hostKind, 32) || "mcp_app",
    nativeParity: eco.nativeParity !== false,
  };
}

function extractExtensionsAndEcosystems(raw) {
  if (!raw) return { extensions: [], detectedEcosystems: [] };
  if (Array.isArray(raw)) return { extensions: raw, detectedEcosystems: [] };
  if (typeof raw === "object") {
    return {
      extensions: Array.isArray(raw.extensions) ? raw.extensions : [],
      detectedEcosystems: Array.isArray(raw.detectedEcosystems) ? raw.detectedEcosystems : [],
    };
  }
  return { extensions: [], detectedEcosystems: [] };
}

function extractDetectedBrowsers(raw) {
  const out = [];
  const pushName = (entry) => {
    const label = typeof entry === "string"
      ? clean(entry, 80)
      : clean(entry?.name || entry?.label || entry?.id, 80);
    if (label && !out.includes(label)) out.push(label);
  };
  if (Array.isArray(raw?.browsers)) {
    for (const b of raw.browsers) pushName(b);
  } else if (raw?.browsers && typeof raw.browsers === "object") {
    if (Array.isArray(raw.browsers.available)) {
      for (const b of raw.browsers.available) pushName(b);
    }
    if (raw.browsers.preferred) pushName(raw.browsers.preferred);
  }
  if (raw?.browser && typeof raw.browser === "object") {
    pushName(raw.browser);
  }
  if (typeof raw?.cdp?.browser === "string" && raw.cdp.browser.trim()) {
    pushName(raw.cdp.browser);
  }
  return out;
}

const DEFAULT_WEB_AI_PROVIDER_NAMES = Object.freeze([
  "ChatGPT",
  "Claude",
  "Gemini",
  "DeepSeek",
  "Kimi",
  "豆包",
  "通义千问",
]);

const WEB_AI_PROVIDER_SHORT_MAP = new Map([
  ["chatgpt", "ChatGPT"],
  ["claude", "Claude"],
  ["gemini", "Gemini"],
  ["deepseek", "DeepSeek"],
  ["kimi", "Kimi"],
  ["doubao", "豆包"],
  ["qwen", "通义千问"],
]);

function extractSupportedWebAiProviders(providers) {
  const out = [];
  const push = (label) => {
    const s = clean(label, 40);
    if (s && !out.includes(s)) out.push(s);
  };
  if (Array.isArray(providers) && providers.length > 0) {
    for (const p of providers) {
      if (typeof p === "string") {
        push(WEB_AI_PROVIDER_SHORT_MAP.get(p.toLowerCase()) || p);
      } else if (p && typeof p === "object") {
        const idKey = clean(p.id, 40).toLowerCase();
        push(clean(p.shortName, 40) || WEB_AI_PROVIDER_SHORT_MAP.get(idKey) || clean(p.name, 40) || idKey);
      }
    }
  }
  for (const fallback of DEFAULT_WEB_AI_PROVIDER_NAMES) {
    push(fallback);
  }
  return out;
}

function summarizeWebAiStatus(raw) {
  if (!raw || typeof raw !== "object") return null;
  const sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
  const providers = Array.isArray(raw.providers) ? raw.providers : [];
  const supportedProviders = extractSupportedWebAiProviders(providers);
  const readySessions = sessions.filter((s) => s && s.status !== "disconnected" && s.status !== "error");
  const detectedBrowsers = extractDetectedBrowsers(raw);
  const browserCount = Math.max(
    detectedBrowsers.length,
    typeof raw.browsers?.count === "number" ? raw.browsers.count : 0,
  );
  const preferredBrowser = clean(
    raw.browsers?.preferred?.name
      || raw.browsers?.preferred?.id
      || detectedBrowsers[0]
      || "",
    80,
  );
  const browserDetected = Boolean(
    raw.browserDetected
    || browserCount > 0
    || raw.browser?.found
    || raw.browser?.executablePath
    || raw.browserPath
    || raw.cdpConnected
    || raw.cdp?.connected,
  );
  return {
    available: browserDetected || readySessions.length > 0 || providers.length > 0,
    browserDetected,
    browserCount,
    preferredBrowser,
    detectedBrowsers,
    supportedProviders,
    cdpConnected: Boolean(raw.cdpConnected || raw.cdp?.connected),
    connectedSessionCount: readySessions.length,
    providerCount: Math.max(providers.length, supportedProviders.length),
    sessions: readySessions.map((s) => ({
      sessionId: clean(s.sessionId || s.id, 80),
      providerId: clean(s.providerId || s.provider, 40),
      label: clean(s.label || s.name || s.providerId, 80),
      status: clean(s.status, 40) || "ready",
    })).filter((s) => s.providerId || s.sessionId),
  };
}

/**
 * Compact `<250` character situational routing table for Agents.
 * Always guaranteed `result.length <= 250` with zero truncated lines.
 */
export function buildCompactAgentRoutingMap(opts = {}) {
  const baseLines = [
    "【外骨骼路由】",
    "全貌→manifest｜空间→spaces/recipe",
    "盲审→review_dispatch｜网页AI→send_session",
    "快照→undo/snapshot｜防覆→artifact_check",
    "照上次→recall_recipe｜续项→project_resume",
    "扩展→EXTENSION_KIT｜去AI味→ACADEMIC_KIT",
    "循环→workflow-loop｜手机→mobile",
    "群聊→team-swarm",
  ];
  let text = baseLines.join("\n");

  const exts = Array.isArray(opts?.extensions)
    ? opts.extensions.filter((e) => e && e.enabled !== false && clean(e.id || e.extensionId, 40))
    : [];
  if (exts.length > 0) {
    const remainingBudget = 250 - text.length;
    const more = exts.length > 2 ? `+${exts.length - 2}` : "";
    const prefix = "\n已装→";
    const maxNamesBudget = Math.max(8, remainingBudget - prefix.length - more.length);
    const ids = exts.slice(0, 2).map((e) => clean(e.id || e.extensionId, 24));
    let extLine = `${prefix}${ids.join("/")}${more}`;
    if (extLine.length > remainingBudget) {
      const perCap = Math.max(4, Math.floor((maxNamesBudget - (ids.length > 1 ? 1 : 0)) / ids.length));
      const trimmed = ids.map((id) => (id.length > perCap ? id.slice(0, perCap) : id));
      extLine = `${prefix}${trimmed.join("/")}${more}`;
    }
    if (text.length + extLine.length <= 250) {
      text += extLine;
    }
  }

  if (text.length > 250) {
    text = text.slice(0, 250);
  }
  return text;
}

/**
 * Build the unified capability catalog merging built-in capabilities, dynamic extensions,
 * detected local compatible ecosystems, and browser Web-AI bridge status.
 */
export function buildCapabilityCatalog(deps = {}) {
  let extRaw = null;
  if (typeof deps.getExtensions === "function") {
    try { extRaw = deps.getExtensions(); } catch { extRaw = null; }
  } else if (typeof deps.getExtensionsSummary === "function") {
    try { extRaw = deps.getExtensionsSummary(); } catch { extRaw = null; }
  } else if (Array.isArray(deps.extensions)) {
    extRaw = deps.extensions;
  }

  let webAiRaw = null;
  if (typeof deps.getWebAiStatus === "function") {
    try { webAiRaw = deps.getWebAiStatus(); } catch { webAiRaw = null; }
  } else if (deps.webAiStatus && typeof deps.webAiStatus === "object") {
    webAiRaw = deps.webAiStatus;
  }

  const { extensions, detectedEcosystems } = extractExtensionsAndEcosystems(extRaw);
  const webAiSummary = summarizeWebAiStatus(webAiRaw);

  const items = BUILTIN_CAPABILITY_REGISTRY.map((cap) => {
    const entry = {
      ...cap,
      slotTypes: [...cap.slotTypes],
      actionHint: { ...cap.actionHint },
      source: "builtin",
      available: true,
    };
    if (cap.id === "browser_web_ai_bridge" && webAiSummary) {
      entry.available = webAiSummary.available;
      const browserLabel = webAiSummary.detectedBrowsers.length > 0
        ? webAiSummary.detectedBrowsers.slice(0, 2).join(" / ")
        : (webAiSummary.preferredBrowser || "");
      entry.statusText = webAiSummary.connectedSessionCount > 0
        ? `已连接 ${webAiSummary.connectedSessionCount} 个网页 AI 会话${browserLabel ? `（${browserLabel}）` : ""}`
        : (webAiSummary.browserDetected
          ? `已检测到本机浏览器${browserLabel ? `（${browserLabel}）` : ""}，可一键连接网页 AI`
          : "暂未检测到本机浏览器，可手动指定本机调试端口");
    }
    return entry;
  });

  const installedExtIds = new Set();
  for (const ext of extensions) {
    if (!ext || ext.enabled === false) continue;
    const mapped = mapExtensionToCatalogEntry(ext);
    if (!mapped) continue;
    installedExtIds.add(mapped.extensionId.toLowerCase());
    items.push(mapped);
  }

  for (const eco of detectedEcosystems) {
    const ecoId = clean(eco?.id || eco?.extensionId || eco?.pluginId, 64).toLowerCase();
    if (!ecoId || installedExtIds.has(ecoId)) continue;
    const mapped = mapDetectedEcosystemToCatalogEntry(eco);
    if (mapped) items.push(mapped);
  }

  if (webAiSummary && webAiSummary.sessions.length > 0) {
    const seenProviders = new Set();
    for (const s of webAiSummary.sessions) {
      const key = (s.providerId || s.sessionId).toLowerCase();
      if (!key || seenProviders.has(key)) continue;
      seenProviders.add(key);
      const label = s.label || s.providerId || "网页 AI";
      items.push({
        id: `web_ai:${key}`,
        providerId: s.providerId || key,
        sessionId: s.sessionId,
        category: "extensions_eco",
        categoryLabel: CATEGORY_LABEL_MAP.get("extensions_eco"),
        title: `网页 AI · ${label}`,
        summary: `已通过本机浏览器桥接的网页版 AI 伙伴（当前状态：${s.status}），可直接进群对话或参与双模型盲审。`,
        example: `在群聊中直接点名「${label}」提问，或将其选为双模型盲审的一路评审者。`,
        slotTypes: ["tool", "widget"],
        humanWhenToUse: `想直接在群聊里向已连接的「${label}」提问，或请它参与双模型对比评审时使用。`,
        whenToUse: `需要借助已连接的网页版「${label}」回答或独立评审时，通过 web-ai/send 或 session-relay 派发。`,
        kitDoc: "shells/ADAPTER_KIT.md",
        toolRef: "POST /api/exoskeleton/web-ai/send | POST /api/exoskeleton/sessions/send",
        actionHint: { kind: "open_web_ai_session", target: s.sessionId || key, label: `对话 ${label}` },
        source: "web_ai",
        available: s.status === "ready",
        statusText: s.status === "ready" ? "在线就绪" : s.status,
      });
    }
  }

  // Optional filtering
  const filterCategory = clean(deps.category, 40).toLowerCase();
  const filterSlotType = clean(deps.slotType, 32).toLowerCase();
  const filterWs = clean(deps.workspaceDir, 400).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

  const filtered = items.filter((item) => {
    if (filterCategory && item.category !== filterCategory) return false;
    if (filterSlotType && VALID_SLOT_TYPES.has(filterSlotType) && !item.slotTypes.includes(filterSlotType)) {
      return false;
    }
    if (filterWs && Array.isArray(item.boundWorkspaces) && item.boundWorkspaces.length > 0) {
      const matched = item.boundWorkspaces.some((bw) =>
        typeof bw === "string" && bw.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === filterWs,
      );
      if (!matched) return false;
    }
    return true;
  });

  const grouped = {};
  const categories = CAPABILITY_CATEGORIES.map((cat) => {
    const catItems = filtered.filter((it) => it.category === cat.id);
    grouped[cat.id] = catItems;
    return {
      ...cat,
      count: catItems.length,
    };
  });

  return {
    ok: true,
    schemaVersion: 1,
    categories,
    count: filtered.length,
    items: filtered,
    grouped,
    compactRoutingMap: buildCompactAgentRoutingMap({ extensions }),
    ...(webAiSummary ? { webAiSummary } : {}),
  };
}

/**
 * Async wrapper around `buildCapabilityCatalog` that safely resolves async `getExtensions()` /
 * `getWebAiStatus()` providers (e.g. `browserWebAi.getStatus()`).
 */
export async function buildCapabilityCatalogAsync(deps = {}) {
  let resolvedExtensions = deps.extensions;
  if (typeof deps.getExtensions === "function") {
    try { resolvedExtensions = await deps.getExtensions(); } catch { resolvedExtensions = null; }
  } else if (typeof deps.getExtensionsSummary === "function") {
    try { resolvedExtensions = await deps.getExtensionsSummary(); } catch { resolvedExtensions = null; }
  }

  let resolvedWebAi = deps.webAiStatus;
  if (typeof deps.getWebAiStatus === "function") {
    try { resolvedWebAi = await deps.getWebAiStatus(); } catch { resolvedWebAi = null; }
  }

  return buildCapabilityCatalog({
    ...deps,
    getExtensions: () => resolvedExtensions,
    getWebAiStatus: () => resolvedWebAi,
  });
}

const STATIC_CAPABILITY_EXPORTS = Object.freeze({
  CAPABILITY_CATEGORIES,
  BUILTIN_CAPABILITY_REGISTRY,
  buildCompactAgentRoutingMap,
  buildCapabilityCatalog,
  buildCapabilityCatalogAsync,
});

const hotRegistryLoaderCache = new Map();

function isSameModulePath(a, b) {
  const na = resolve(a).replace(/[\\/]+$/, "");
  const nb = resolve(b).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function getHotCapabilityRegistryLoader(opts = {}) {
  const targetFile = typeof opts.modulePath === "string" && opts.modulePath.trim()
    ? resolve(opts.modulePath.trim())
    : CAPABILITY_REGISTRY_FILE;
  const targetDir = dirname(targetFile);
  const entryRel = basename(targetFile);
  const sameAsCurrent = isSameModulePath(targetFile, CAPABILITY_REGISTRY_FILE);
  const enabled = typeof opts.hotReload === "boolean"
    ? opts.hotReload
    : isHotReloadableDir(targetDir);

  if (!enabled && sameAsCurrent) {
    return null;
  }

  const cacheKey = `${process.platform === "win32" ? targetFile.toLowerCase() : targetFile}::${enabled ? "hot" : "static"}`;
  if (hotRegistryLoaderCache.has(cacheKey)) {
    return hotRegistryLoaderCache.get(cacheKey);
  }

  const loader = createHotModuleLoader({
    baseDir: targetDir,
    entryRel,
    depFiles: [entryRel],
    enabled: enabled || !sameAsCurrent,
    loadInitialFromBaseDir: !sameAsCurrent,
    fallback: STATIC_CAPABILITY_EXPORTS,
    extract: (mod) => {
      if (
        typeof mod?.buildCapabilityCatalog !== "function"
        || typeof mod?.buildCapabilityCatalogAsync !== "function"
        || typeof mod?.buildCompactAgentRoutingMap !== "function"
      ) {
        return null;
      }
      return {
        CAPABILITY_CATEGORIES: Array.isArray(mod.CAPABILITY_CATEGORIES) ? mod.CAPABILITY_CATEGORIES : CAPABILITY_CATEGORIES,
        BUILTIN_CAPABILITY_REGISTRY: Array.isArray(mod.BUILTIN_CAPABILITY_REGISTRY)
          ? mod.BUILTIN_CAPABILITY_REGISTRY
          : BUILTIN_CAPABILITY_REGISTRY,
        buildCompactAgentRoutingMap: mod.buildCompactAgentRoutingMap,
        buildCapabilityCatalog: mod.buildCapabilityCatalog,
        buildCapabilityCatalogAsync: mod.buildCapabilityCatalogAsync,
      };
    },
  });
  hotRegistryLoaderCache.set(cacheKey, loader);
  return loader;
}

/**
 * Load the latest capability registry exports on demand in dev/source mode (busting ESM cache
 * when `capability-registry.mjs` changes on disk, and safely falling back to the last known good
 * snapshot on transient syntax errors). Zero overhead in packaged/production installs.
 */
export async function loadLatestCapabilityRegistry(opts = {}) {
  const loader = getHotCapabilityRegistryLoader(opts);
  if (!loader) return STATIC_CAPABILITY_EXPORTS;
  return await loader.getLatest();
}

/**
 * Mount `GET /api/exoskeleton/capabilities/catalog` onto a WebServer adapter.
 */
export function mountCapabilityRegistryRoutes(webServer, deps = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountCapabilityRegistryRoutes requires WebServer.register()");
  }
  const checkAccess = typeof deps.checkAccess === "function"
    ? deps.checkAccess
    : () => ({ ok: true, status: 200, error: "" });
  const sendJson = typeof deps.sendJson === "function" ? deps.sendJson : sendJsonDefault;
  const hotLoader = getHotCapabilityRegistryLoader({
    modulePath: deps.modulePath,
    hotReload: deps.hotReload,
  });

  const getSyncExports = () => (hotLoader ? hotLoader.getSync() : STATIC_CAPABILITY_EXPORTS);
  const getLatestExports = async () => (hotLoader ? await hotLoader.getLatest() : STATIC_CAPABILITY_EXPORTS);

  const getCatalog = (overrides = {}) => getSyncExports().buildCapabilityCatalog({ ...deps, ...overrides });
  const getCatalogAsync = async (overrides = {}) => {
    const mod = await getLatestExports();
    return await mod.buildCapabilityCatalogAsync({ ...deps, ...overrides });
  };

  const dispose = webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/capabilities/catalog",
    auth: "anonymous",
    handler: async (req, res) => {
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
      let category = "";
      let slotType = "";
      let workspaceDir = "";
      try {
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        category = sp.get("category") || "";
        slotType = sp.get("slotType") || "";
        workspaceDir = sp.get("workspaceDir") || "";
      } catch { /* ignore */ }
      const catalog = await getCatalogAsync({ category, slotType, workspaceDir });
      sendJson(res, 200, catalog);
    },
  });

  return {
    getCatalog,
    getCatalogAsync,
    refreshHot: getLatestExports,
    getHotError: () => (hotLoader ? hotLoader.getLastError() : null),
    getCompactRoutingMap: () => getSyncExports().buildCompactAgentRoutingMap({
      extensions: extractExtensionsAndEcosystems(
        typeof deps.getExtensions === "function"
          ? deps.getExtensions()
          : (typeof deps.getExtensionsSummary === "function" ? deps.getExtensionsSummary() : []),
      ).extensions,
    }),
    dispose() {
      try { dispose?.(); } catch { /* ignore */ }
    },
  };
}
