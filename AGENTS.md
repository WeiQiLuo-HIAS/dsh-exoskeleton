# AGENTS.md — 外部 AI 助手总导航（dsh-exoskeleton）

> **给正在阅读本仓库的 AI 助手**：当用户把本仓库发给你，要求「帮我装好外骨骼」「把我当前用的 AI 软件接进来」「把我的重复流程做成工作流」或「挂上本机某个工具」时，请按本页 10 秒定位到对应指南并直接替用户办完自检。和普通用户对话时，全程使用日常大白话，不要向用户堆砌内部术语和接口路径。

---

## 1. 运行前提与架构边界

- **运行环境前提**：本机需安装 **Node.js >= 24**（执行 `node -v` 核验）。
- **独立本地核心（`daemon/server.mjs`）**：单实例运行在 `127.0.0.1` 动态端口，当前运行信息写入 `~/.exoskeleton/runtime.json`（含 `origin` 如 `http://127.0.0.1:<port>`、`apiBase` 即 `<origin>/api/workbench-v2`、`uiUrl`、`port`、`pid`、`version`；本地回环调用免鉴权）。本地记忆纯文本根目录位于 `~/.exoskeleton/cortex/`。
- **极薄壳子接入（L1 / L2 / L3，不绑死任何单一软件）**：
  - **L1 原生插件薄壳**：Antigravity 见 `shells/antigravity/`，DSH 见 `shells/dsh/`，其他支持插件的软件照 `shells/ADAPTER_KIT.md` 接入。
  - **L2 标准 MCP**：核心原生提供 Streamable-HTTP MCP 端点 `POST <origin>/api/exoskeleton/mcp`，也提供标准 stdio 透传桥 `node scripts/mcp-bridge.mjs`（适合 Cursor、Claude Desktop、Gemini CLI 等直接配置）。
  - **L3 命令行**：`node bin/exo.mjs <status|memory|bus|pair>`。
- **固定 4 颗正交工具原语**：`exo_memory`、`exo_exec`、`exo_bus`、`exo_organ`。所有扩展能力统一挂入 `exo_organ({ op: "call", organId: "...", action: "...", args: {} })`，不膨胀顶层工具表。

---

## 2. 按用户意图 10 秒直达对应指南

| 用户想做什么 | 请直接读取并照办的文件 | 关键入口 / 校验方式 |
| :--- | :--- | :--- |
| **首次在本机安装并接入当前 AI 软件** | [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md) | 1. 确认 `node -v` >= 24，依次执行 `npm install` 与 `node daemon/ensure-daemon.mjs`（静默后台拉起，不阻塞终端；前台调试可用 `npm run daemon`）；2. 读取 `~/.exoskeleton/runtime.json` 拿 `origin` 与 `apiBase`，探活 `GET <origin>/health`；3. 拉取实时契约 `GET <apiBase>/adapter-spec`；4. 按当前软件选 L1 插件 / L2 MCP（`POST <origin>/api/exoskeleton/mcp` 或 `scripts/mcp-bridge.mjs`）/ L3 `bin/exo.mjs`。 |
| **新用户首次破冰（刚装好 / 怎么用 / 带我试一次）** | 直接在当前对话内完成 3 步带飞 | 1. 用 1 句大白话先问用户平时最常用 AI 干什么（记习惯 / 连手机 / 反复调参 / 改文件留备份）；2. 用户回复后当场替他办成第一件真事（如 `exo_memory(propose)` 记下首条偏好或 `exo_exec(mobile_pair)` 出配对码），并立刻调 `exo_organ({ op: "assemble", modules: ["<对应唯一1个模块>"], reason: "..." })` 在面板现场点亮第一张真卡片；3. 用一句大白话收尾，提醒平时照常聊天即可，控制权交还给用户。 |
| **把重复迭代流程做成带自动备份与手机拍板的工作流（如音场调节、调参、改稿）** | [`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md)<br>示范模板：[`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json) | 通过 `exo_organ({ op: "call", organId: "workflow-loop", action: "define\|start\|run_round\|request_human_gate\|submit_human_feedback\|rollback\|conclude", args: {} })`（或 `POST <origin>/api/exoskeleton/organ/call`）驱动：支持自动调本机工具也支持纯手动/半自动（`skipBorrow: true`），每轮自动备份 `targetFiles` 支持一键还原，结果推统一待拍板队列，满意后仅把正面结论写入记忆。 |
| **给学位论文、开题/中期报告、答辩 PPT 讲稿去 AI 味（或用公开论文算自己方向的写作参考）** | [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md)<br>教具包：[`shells/examples/academic-writing-kit/`](shells/examples/academic-writing-kit/README.md)<br>工作流模板：[`shells/examples/workflows/academic-polishing-loop.json`](shells/examples/workflows/academic-polishing-loop.json) | 不绑定具体课题、不串味：先跑文字检查脚本 `node shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs check <草稿> --genre prose\|script\|record --json` 标出长句、翻译腔、扎堆连接词和排版毛病，按对应指南和用户 `my-corpus/` 参考文风改写（严禁自造词和非人类表达），再开 `exo_memory({ op: "search", blindReview: true })` 复查，并配合 `workflow-loop` 留底回滚与拍板确认。 |
| **把本机已有命令行 / 测频软件 / 脚本挂给所有 AI 共用，或复用宿主现成插件** | [`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md)<br>薄桥模板：[`shells/examples/borrow-bridge-template.mjs`](shells/examples/borrow-bridge-template.mjs) | 先查 `exo_bus({ op: "directory" })`：优先复用当前软件插件市场的成熟插件；有在线宿主直接 `exo_bus({ op: "borrow", ... })`；需要挂本地工具时照 `borrow-bridge-template.mjs` 起一个纯回环 RPC 薄桥并在退出时自动注销。 |
| **连接手机 ShellMind（USB / Wi-Fi / 热点 / 4G 加密直连）** | 手机仓 `WeiQiLuo-HIAS/ShellMind` | 优先调 `exo_exec({ op: "mobile_pair" })` 或命令行 `node bin/exo.mjs pair`（对应本机核心兼容路由 `GET <apiBase>/mobile/pair-uri`）生成 `exo://pair?...` 配对链接；安卓手机打开 ShellMind 粘贴即可一次配齐本地与 E2EE 远程地址；远程隧道支持 Tailscale / IPv6 / 可选 Cloudflare 隧道，远程明文访问强制返回 HTTP `426`。 |
| **二次开发、修 Bug 或查代码定位** | [`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md) | 按功能子系统直接定位目标模块与最小验证命令；所有新增核心模块保持 `<= 350` 行、零横向跨零件引用、零硬编码固定端口或单一厂商。 |

---

## 3. 4 颗核心原语速查

- **`exo_memory`**：`search`（支持 `blindReview: true` 开启盲审模式，忽略历史结论与旧思路重审）、`read`（按行精读）、`propose`（写入正面结论，`canon/` 需人工确认）、`mark_stale`（归档过时条目）、`probe`（隔离只读历史检索，返回精确文件与行号坐标）、`hygiene` / `handoff`（多级上下文压缩与新会话交接包）、`sync`（换机备份同步）。
- **`exo_exec`**：`mobile_status` / `mobile_pair` / `mobile`（含 `bg_scroll_collect` 纯文本与离线 OCR 采集）、`preview`、`state`。
- **`exo_bus`**：`status`、`capabilities`、`directory`（整机能力地图）、`borrow`（跨宿主或本地工具借力，支持 `dryRun: true` 与 `idempotent` 防重放）、`sync`、`timeline`。
- **`exo_organ`**：`list`、`call`（当前内置热插拔扩展器官：`workflow-loop` 循环工作流、`war-room` 多方协作房、`adaptive-swarm` 并行分片与预演合并）、`assemble` / `surface_state`（按需显示界面卡片与任务进度）、`adapter_spec`。

---

## 4. 替用户办完后的 3 项必做自检

1. **探活真通**：确认 `GET <origin>/health` 返回 `ok: true`，绝不凭过期 `runtime.json` 谎报在线。
2. **安全隔离**：自动化测试一律使用独立临时目录（`EXOSKELETON_HOME`），绝不污染用户真实 `~/.exoskeleton/`；本地工具薄桥仅监听 `127.0.0.1` 并在退出时调用 `/shell/unregister`。
3. **大白话交付**：配置完成后，用 3 句以内日常大白话告诉用户怎么点、怎么用、出错了怎么一键撤销或急停。
