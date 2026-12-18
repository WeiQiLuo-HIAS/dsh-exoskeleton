/**
 * 内置活说明书：按当前真机动态汇总已挂载的工具、角色与面板，生成六张场景折叠卡 + 完整 Markdown。
 * 只读、零副作用；外部客户端与设置面板读的是同一份真值。
 */
import type { WorkbenchChassis } from "../../core/contracts.ts";
import { buildPlainUserGuide, type PlainUserGuide } from "./plain-guide.ts";

export interface LiveManualSection {
  id: string;
  /** 场景标题，与前端折叠卡一一对应。 */
  title: string;
  summary: string;
  steps: string[];
}

export interface LiveManualTargetSummary {
  id: string;
  name: string;
  status: string;
  detected: boolean;
  skillDir: string;
}

export interface LiveManualOptions {
  chassis: WorkbenchChassis;
  workspaceDir: string;
  apiBase?: string;
  targets?: LiveManualTargetSummary[];
}

export interface LiveManual {
  ok: true;
  workspaceDir: string;
  apiBase: string;
  wakePrompt: string;
  sections: LiveManualSection[];
  tools: string[];
  roles: string[];
  panels: string[];
  markdown: string;
  plainGuide: PlainUserGuide;
  generatedAt: string;
}

export const WAKE_PROMPT = "用 dsh-workbench 接管当前项目并开启后台监听";

const clip = (text: string, max = 80): string => {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
};

const oneLine = (items: string[]): string => (items.length > 0 ? items.join(" | ") : "（无）");

function buildSections(ctx: {
  workspaceDir: string;
  apiBase: string;
  tools: string[];
  roles: string[];
  panels: string[];
  targets: LiveManualTargetSummary[];
}): LiveManualSection[] {
  const linked = ctx.targets.filter((t) => t.status === "linked").map((t) => t.name);
  const detected = ctx.targets.filter((t) => t.detected && t.status !== "linked").map((t) => t.name);
  const toolHint = ctx.tools.slice(0, 6).join("、") || "wb_surface、wb_plan、wb_ticket";

  return [
    {
      id: "quickstart",
      title: "30 秒看懂外骨骼工作台（小模型的支撑骨架 · 大模型的外挂工具箱）",
      summary: "核心哲学是「小模型的支撑骨架，大模型的外挂工具箱，不限死任何东西」：右下角胶囊是总入口，平时零侵入，复杂活展开右侧停靠坞把一句话交给团队推进。",
      steps: [
        `点右下角胶囊 →「原型沙盘 / 蓝图与草稿本 / 任务看板 / 实时事件流 / 手机遥控」；当前已挂载面板：${oneLine(ctx.panels)}`,
        "小事一句话直接甩快单，大工程先在沙盘和活蓝图对齐图景再机械拆单，不靠聊天记录硬扛记忆。",
        `常用工具：${toolHint}（共 ${ctx.tools.length} 个，通过 \`/state\` 动态暴露给内部与外部 MCP，随时可插拔）。`,
        `本机回环调用支持一行 \`curl\` 直接请求 \`${ctx.apiBase}/state\` 或 \`/tool\`（无需额外 \`X-Workbench-*\` 自定义请求头）。`,
      ],
    },
    {
      id: "blueprint-sandbox",
      title: "大工程：纯净同源沙盘、半圆光标与活蓝图配合",
      summary: "整体交互终态归「原型沙盘」（纯净同源 /preview，支持外链 CDN 与直读 DOM），模块终态与硬边界归「活蓝图」，施工切片归任务看板。",
      steps: [
        "在沙盘里把终态做成可交互原型（`/preview` 为真同源沙盘：仅拦 `.env`/`.git`/`.workbench` 等敏感路径返回 `403`，不注 `CSP: sandbox` 与探针脚本，原生支持外链 CDN、ES Modules、`localStorage`、`.mp4` `206` Range 流式拖动与 iframe 内虚拟光标落点），人类直接点着拍板。",
        "拍板后 `wb_plan action=commit` 落成三面蓝图节点（form / scenario / capability），它就是防失忆的设计真值。",
        "`wb_ticket action=dispatch nodeId=<章节>` 把章节拆成施工切片（默认并发上限 `maxConcurrentWorkers: 4`）；大工程可 `dispatch --hold` 攒齐后 `wb_ticket action=release` 统一开闸；多光标聚集时按半圆扇形防叠展开并叠加 `Micro-drift` 微漂移与双向能量光束脉冲。",
        "施工中随时双向对话：点任务协作图节点、虚拟光标或工单即可开 `💬 双向对话` 气泡窗（`POST/GET /api/workbench-v2/dialogue`），或调 `wb_ticket action=intervene` 原地 steer 纠偏。",
        "透明动作表盘与慢模型稳态运行：实时展示当前正在执行的动作与耗时；遇到对话卡住时可点 `🔄 重拉工位`，完整保留未提交的代码修改并换一个新会话继续接力。",
      ],
    },
    {
      id: "quick-ticket",
      title: "日常一句话快单与跨角色协同（wb_sync）",
      summary: "80% 的修补不需要仪式：一句话就是一张单；代理间还可通过 wb_sync 定向寻址、自动唤醒与上报裁决。",
      steps: [
        "直接说「把主按钮改成 999px 胶囊圆角」这类单点需求，主控走 `wb_ticket action=quick` 一步落单。",
        `也可以自己动手：\`node scripts/wb.mjs quick <标题> <目标> --workspace ${ctx.workspaceDir}\`。`,
        "跨角色主动沟通：`wb_sync` 支持 `@coordinator` / `@qa` / `@worker.<role>` / `@T-xxxx` / `@human` / `@all` 及 `ticketId`、`urgent`、`needDecision`、`options`；空闲时自动唤醒回传气泡，忙碌时自动延后送达（内置 4 轮防互刷熔断，裁决结果自动推回原工单执行人）。",
        "双账本知识库（`wb_vault`）：长期账本（`USER.md`/`wiki`/`journal.jsonl` 按工作区隔离并基于 `mtime` 增量自动重建 FTS5 索引，首轮抢跑不锁死空 KV 缓存）+ 短期便签（`ttlHours` / `scope:\"transient\"`，自动过期不污染冻结 `USER.md`）。",
        "交卷前执行代理必须跑通 typecheck 与测试；测试或施工触发敏感操作拦截时先由主控通过 `wb_orchestrator(action=\"triage_approval\")` 分诊（拦截并指导改安全方案，或升级请人类确认，绝不代人批准）；`wb_submit` 之后黑盒 QA 先测真机可用性，再对照蓝图判是否滑坡降级；带 `skipQa: true` 的专职角色（如 `worker.errand`）可直接结单，教训按工作区沉淀进纯文本知识库。",
      ],
    },
    {
      id: "client-bridge",
      title: "跨端外接与手机遥控怎么一键闭环",
      summary: `在外部 AI 客户端或手机端（包括 ShellMind（随身外骨骼））也能遥控本工作台：跨端触手只写 15 行休眠门铃，手机遥控提供极简核心网关与伴侣生态。已接入：${oneLine(linked)}；已检测待接入：${oneLine(detected)}。`,
      steps: [
        "外部桌面客户端：在「跨端大脑触手」点「一键接入」，或调 `wb_bridge action=link targetId=claude-code`；写入受管 SKILL.md + scripts/wb.mjs 副本；也可在「📱 手机遥控」点「📋 复制 AI 接入引导卡」直接复制 `/remote/skill.md` 与 Streamable HTTP MCP 入口。",
        `去外部客户端粘贴唤醒口令：「${WAKE_PROMPT}」；\`scripts/mcp-bridge.mjs\` 从 \`/state\` 动态同步工具/角色，远程 AI 亦可直连 \`GET ${ctx.apiBase}/remote/skill.md\`（\`?token=\` / Bearer / 回环免密）与 Streamable HTTP \`POST ${ctx.apiBase}/remote/mcp\`。`,
        "手机端与远程通知：打开右下角「📱 手机遥控」或调 `wb_remote(action=\"guide\")`，支持自带手机网页 `/remote/ui`（点「📱 手机扫码」自动生成 2 分钟一次性免密门票二维码，换领 `HttpOnly` Cookie 免手输密钥）、ShellMind（随身外骨骼）双向 1 步弹窗确认配对与对称 6 位限时配对码、`急单：xxx`、`草稿：xxx`、局域网通知推送与微信/飞书等聊天工具。",
        "跨端实拍与标准 MCP 闭环：ShellMind（随身外骨骼）或手机网页可直接把现场照片/截图传入原型沙盘预览并按需唤醒对应工单；副屏操作优先走标准 `POST /mcp` JSON-RPC 2.0 协议，已配对设备信息独立持久化于 `~/.dsh/workbench-v2/mobile-companion.json`（按 USB/LAN/热点/Tailscale 分槽且防多实例互抢）。",
        `活说明书随时可取：GET ${ctx.apiBase}/manual 或 \`wb_bridge action=manual\`（本地回环一行 curl 直调，无需多余自定义头）。`,
      ],
    },
    {
      id: "dropin-part",
      title: "怎么丢一个单文件给工作台长出新工具",
      summary: "不用改宿主、不用重新编译：把 `.mjs`/`.ts` 或带 `# @wb-part` 头的 `.py` 丢进 `.workbench/parts/` 或 `~/.dsh/workbench-v2/parts/`，工作台自动热长出工具、角色与路由。",
      steps: [
        "典型官方样板 ShellMind（随身外骨骼）：在「📱 手机遥控」点「🧩 一键装入无线移动伴侣扩展零件」、直接访问 `/remote/mobile/*` 触发零点击懒挂载，或手动放进全局零件目录。",
        "装入后无需改动内核即可热挂载多工作区共享的局域网手机控制台（端口占用时会自动顺延更换）、局域网广播发现服务，以及电脑主动直连手机副屏的反向执行通道。",
        "自动发现与双向 1 步配对闭环：自适应探测同 Wi-Fi、手机热点网关、中文 Windows ARP 邻居、mDNS（`_shellmind._tcp.local.` / `_dsh-exoskeleton._tcp.local.`）、UDP 广播、Tailscale 与 USB 调试通道（自动屏蔽虚拟网卡与代理假 IP）；支持电脑/手机双向 1 步弹窗确认配对与 6 位限时码备用；内置核心角色动态放行匹配工具，第三方单文件插件也可按角色零硬编码授予工具权限（禁用红线永远不可绕过），同时支持免验收直结的外勤轻骑角色。",
        "新零件与新工具会自动出现在 `wb_surface action=catalog`、`GET /state` 与「设置 → 外骨骼工作台」开关里；删文件或停用即零残留退场（含关联 `RoleToolGrant` 自动注销）。",
        "需要接外部模型或外部 Harness 时，走通用 ACP stdio 插槽（external-router）或原生 ctx.llm.registerAdapter，不必造第二宿主。",
      ],
    },
    {
      id: "model-onboarding",
      title: "装机模型引导与实时谷价错峰省钱发车",
      summary: "向宿主做减法：API Key / 兼容网关模型请直接使用 DSH 原生「设置 → 模型」（内置 llm-pi-ai 多模型支持）；工作台 external-router 专注免 API Key 本地订阅制 ACP CLI Client，并可按需开启角色级实时峰谷工单闸门。",
      steps: [
        `先查现状：GET ${ctx.apiBase}/config 读取 \`availableModelGroups\` 与 \`hostLlmProviders\`，看清 DSH 原生「设置 → 模型」已配置的渠道与本机 ACP 模型下拉清单。`,
        "API Key 与 OpenAI/Anthropic/Gemini/DeepSeek 兼容网关模型：直接在 DSH 原生「设置 → 模型」填写并启用，工作台会自动同步进角色模型下拉框，无需走工作台外接。",
        `免 API Key 本地订阅制 ACP CLI（如 \`agy\`、\`claude-agent-acp\`、\`codex-acp\`、\`gemini --acp\` 等）：排查 PATH 中支持 \`acp\` / \`--stdio\` 的已登录本地命令，写入 \`~/.dsh/workbench-v2/config.json\` 的 \`externalRouters\`（或 POST ${ctx.apiBase}/config）并刷新，再在「设置 → 外骨骼工作台 → 角色模型分工」勾选主控 / 执行 / 科研 / 黑盒 QA 模型。`,
        "错峰省钱发车：在设置页开启「🌙 角色级实时峰谷工单闸门」（`new-only` 或 `checkpoint`），运行时实时抓取 DeepSeek 峰谷时段与当年法定节假日，只拦分时计价 Worker，主控/QA 不受阻，急单可点「⚡ 急单」随时豁免。",
      ],
    },
  ];
}

function buildMarkdown(input: {
  workspaceDir: string;
  apiBase: string;
  tools: string[];
  roles: string[];
  panels: string[];
  targets: LiveManualTargetSummary[];
  sections: LiveManualSection[];
  generatedAt: string;
}): string {
  const lines: string[] = [
    "# DSH 外骨骼工作台 (dsh-exoskeleton) · 内置活说明书（Live Kernel Manual）",
    "",
    `> 内核实时生成于 ${input.generatedAt}：工具、角色、面板均来自当前真机，不是手写快照。`,
    "",
    `- 工作区：\`${input.workspaceDir}\``,
    `- 接口：\`${input.apiBase}\`（自动从 runtime-endpoint.json 发现）`,
    `- 唤醒口令：\`${WAKE_PROMPT}\``,
    `- 已挂载角色（${input.roles.length}）：${oneLine(input.roles)}`,
    `- 已挂载工具（${input.tools.length}）：${oneLine(input.tools)}`,
    `- 已挂载面板（${input.panels.length}）：${oneLine(input.panels)}`,
  ];

  if (input.targets.length > 0) {
    lines.push("", "## 跨端外接触手状态");
    for (const target of input.targets) {
      const state = target.status === "linked" ? "已接入" : target.status === "modified" ? "检测到手动修改" : target.detected ? "已检测到目录" : "未检测到目录";
      lines.push(`- ${target.name}：${state} · \`${target.skillDir}\``);
    }
  }

  lines.push("", "## 外部贴身管家三步闭环");
  lines.push(
    `1. \`node scripts/wb.mjs bind --workspace <dir>\`  以 external 主控身份绑定当前工程`,
    `2. \`node scripts/wb.mjs quick <标题> <目标>\` 或 \`node scripts/wb.mjs dispatch <章节id> --hold\`  落盘工单，按需 \`release\` 开闸`,
    `3. \`node scripts/wb.mjs watch --workspace <dir>\`  静默忽略中间信息，仅在里程碑完成 / 异常 / 人类拍板时唤醒`,
  );

  input.sections.forEach((section, index) => {
    lines.push("", `## ${index + 1}. ${section.title}`, "", section.summary, "");
    for (const step of section.steps) lines.push(`- ${step}`);
  });

  lines.push("", "---", "本说明书随零件挂载实时变化；停用零件后对应工具与面板会自动消失。");
  return lines.join("\n") + "\n";
}

/** 汇总当前真机的工具、角色、面板与跨端状态，产出活说明书。 */
export function buildLiveManual(opts: LiveManualOptions): LiveManual {
  const tools = opts.chassis.getTools().map((tool) => tool.name).sort();
  const roles = opts.chassis.getRoles().map((role) => role.id).sort();
  const panels = opts.chassis.getPanels().map((panel) => panel.id).sort();
  const targets = (opts.targets ?? []).map((target) => ({ ...target }));
  const apiBase = (opts.apiBase ?? "").trim() || "http://127.0.0.1:10977/api/workbench-v2";
  const sections = buildSections({
    workspaceDir: opts.workspaceDir,
    apiBase,
    tools,
    roles,
    panels,
    targets,
  });
  const generatedAt = new Date().toISOString();
  const plainGuide = buildPlainUserGuide();
  const markdown = buildMarkdown({
    workspaceDir: opts.workspaceDir,
    apiBase,
    tools,
    roles,
    panels,
    targets,
    sections,
    generatedAt,
  });

  return {
    ok: true,
    workspaceDir: opts.workspaceDir,
    apiBase,
    wakePrompt: WAKE_PROMPT,
    sections,
    tools,
    roles,
    panels,
    markdown,
    plainGuide,
    generatedAt,
  };
}

/** 供工具返回的紧凑摘要：不重复整份 Markdown，同时附上面向普通人的零黑话活说明书。 */
export function summariseManual(manual: LiveManual): Record<string, unknown> {
  return {
    ok: true,
    workspaceDir: manual.workspaceDir,
    apiBase: manual.apiBase,
    wakePrompt: manual.wakePrompt,
    tools: manual.tools,
    roles: manual.roles,
    panels: manual.panels,
    sections: manual.sections.map((section) => ({
      id: section.id,
      title: section.title,
      summary: clip(section.summary, 120),
      stepCount: section.steps.length,
    })),
    plainGuideAiInstruction: manual.plainGuide.aiInstruction,
    plainGuideTopics: manual.plainGuide.topics.map((t) => ({ id: t.id, question: t.question })),
    plainGuideMarkdown: manual.plainGuide.markdown,
    markdown: manual.markdown,
  };
}
