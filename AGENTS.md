# AGENTS.md — 外部 AI 助手总导航（dsh-exoskeleton）

> **给正在阅读本仓库的 AI 助手**：当用户把本仓库发给你，要求「帮我装好外骨骼」「把我当前用的 AI 软件接进来」「拉朋友和他的 AI 进多人协作群」「帮我把中继装到云服务器」或「把我的重复流程做成工作流」时，请按本页 10 秒定位到对应指南并**全程一键代劳、验证跑通**。铁律：**除了人类付款买服务器和亲自解锁/授权以外，所有装环境、搭中继、建群、绑会话、拉队友入群均由 AI 直接执行，绝不把命令行丢给普通用户让他自己敲**；和用户交流全程使用大白话。

---

设计或修改功能时，先看[人机协同的五个设计问题](docs/blueprint.md#人机协同的五个设计问题)。以一次不提示功能名的实际试用检查可达性，并检查成果能否被下一个功能直接接走。

## 1. 运行前提与架构边界

- **运行环境前提**：本机需安装 **Node.js >= 24**（执行 `node -v` 核验）。
- **独立本地核心（`daemon/server.mjs`）**：单实例运行在 `127.0.0.1` 动态端口，当前运行信息写入 `~/.exoskeleton/runtime.json`（含 `origin` 如 `http://127.0.0.1:<port>`、`apiBase` 即 `<origin>/api/workbench-v2`、`uiUrl`、`port`、`pid`、`version`；本地回环调用免鉴权）。本地记忆纯文本根目录位于 `~/.exoskeleton/cortex/`。
- **极薄壳子接入（L1 / L2 / L3，不绑死任何单一软件）**：
  - **L1 原生插件薄壳**：Antigravity 见 `shells/antigravity/`，DSH 见 `shells/dsh/`，中立通用薄壳桥见 `shells/core-bridge.mjs`（默认空权限集 `capabilities: []`），其他软件照 `shells/ADAPTER_KIT.md` 接入。
  - **L2 标准 MCP**：核心原生提供 Streamable-HTTP MCP 端点 `POST <origin>/api/exoskeleton/mcp`，也提供标准 stdio 透传桥 `node scripts/mcp-bridge.mjs`（适合 Cursor、Claude Desktop、Codex、Gemini CLI 等直接配置）。
  - **L3 命令行**：`node bin/exo.mjs <status|memory|bus|pair>`。
- **固定 4 颗正交工具原语**：`exo_memory`、`exo_exec`、`exo_bus`、`exo_organ`。所有内核工具（`wb_plan`、`wb_ticket`、`wb_sync`、`wb_surface`）与扩展器官（`workflow-loop`、`war-room`、`adaptive-swarm`）统一通过 `exo_organ({ op: "call", organId: "...", action: "...", args: {}, workspaceDir: "..." })` 调用，不膨胀顶层工具表。

---

## 2. 按用户意图 10 秒直达对应指南

| 用户想做什么 | 请直接读取并照办的文件 | 关键入口 / 校验方式 |
| :--- | :--- | :--- |
| **重开 Windows Codex，回原会话核实线路** | [本机宿主重启与回验](docs/host-restart.md) | 在原会话运行 `node bin/exo.mjs host restart codex` 只读预检。只由机主指定的发起人确认一次，按原号查回执。与重载外骨骼本身分开。 |
| **首次在本机安装并接入当前 AI 软件** | [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)<br>中立薄壳桥：[`shells/core-bridge.mjs`](shells/core-bridge.mjs) | **首选一键自愈命令**：确认 `node -v` >= 24 后，直接在仓库根目录执行 `node scripts/bootstrap.mjs`（等同 `npm run setup` / `npm start`，无需 `npm install` 即可使用预置内核）。它会自动完成：登记源码路径到 `~/.exoskeleton/repo-root.txt`、自动备份原配置并将 Antigravity（`~/.gemini/config/plugins/exoskeleton-shell/` 全套插件含 hooks/sidecars/MCP/skills）、Codex、DSH、Cursor、Claude 等本机已装 AI 插件一步装齐，随后后台拉起单实例中枢并完成 `GET <origin>/health` 探活（只读体检可加 `--check`，同步更新可加 `--sync`）。**切勿只跑 `node daemon/server.mjs` 就宣布完工**（纯启动中枢不会自动安装 Antigravity/Codex 插件）。若需通过 HTTP 单独接入，也可调用 `GET <origin>/api/exoskeleton/desktop/discover-ais` 与 `POST <origin>/api/exoskeleton/desktop/connect-ai`。 |
| **在多工作区中共写蓝图、登记 HTML 沙盒、留批注与拆工单** | [`shells/BLUEPRINT_KIT.md`](shells/BLUEPRINT_KIT.md) | 务必显式传 `workspaceDir`：通过 `exo_organ({ op: "call", organId: "wb_plan" \| "wb_ticket", args: {...}, workspaceDir: "<项目目录>" })` 或 `POST <apiBase>/tool` 读写总纲/章节/预览/批注/工单，预览登记支持省略 `versionId` 自动生成；返回附带项目直达链接 `<origin>/?workspaceDir=...`；用 `GET <apiBase>/workspaces` 查看和切换已挂载项目。 |
| **新用户首次破冰（刚装好 / 怎么用 / 带我试一次）** | 直接在当前对话内完成 3 步带飞 | 1. 用 1 句大白话先问用户平时最常用 AI 干什么（记习惯 / 连手机 / 反复调参 / 改文件留备份）；2. 用户回复后当场替他办成第一件真事（如 `exo_memory(propose)` 记下首条偏好、调用 `POST /api/exoskeleton/undo/snapshot` 为普通文件夹留底或 `exo_exec(mobile_pair)` 出配对码），仅在确实需要人工操作界面时按需展示对应模块，平时保持首屏安静；3. 用一句大白话收尾，控制权交还给用户。 |
| **普通文件夹（非 Git）改文件前自动留底与无损撤回** | 路由：`POST /api/exoskeleton/undo/snapshot` · `GET /api/exoskeleton/undo/list` · `POST /api/exoskeleton/undo/revert` | 不污染普通目录、无需初始化 Git：改文件前调用 `POST /api/exoskeleton/undo/snapshot` 传 `{ workspaceDir, files, label }` 拍本地轻量快照；还原时自动先备份当前版，连撤回本身也可反悔。 |
| **把重复迭代流程做成带自动备份与手机拍板的工作流（如音场调节、调参、改稿）** | [`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md)<br>示范模板：[`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json) | 通过 `exo_organ({ op: "call", organId: "workflow-loop", action: "define\|start\|run_round\|request_human_gate\|submit_human_feedback\|rollback\|conclude", args: {} })`（或 `POST <origin>/api/exoskeleton/organ/call`）驱动：支持自动调本机工具也支持纯手动/半自动（`skipBorrow: true`），每轮自动备份 `targetFiles` 支持一键还原，结果推统一待拍板队列，满意后仅把正面结论写入记忆。 |
| **给学位论文、开题/中期报告、答辩 PPT 讲稿去 AI 味（或用公开论文算自己方向的写作参考）** | [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md)<br>教具包：[`shells/examples/academic-writing-kit/`](shells/examples/academic-writing-kit/README.md)<br>工作流模板：[`shells/examples/workflows/academic-polishing-loop.json`](shells/examples/workflows/academic-polishing-loop.json) | 不绑定具体课题、不串味：先跑文字检查脚本 `node shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs check <草稿> --genre prose\|script\|record --json` 标出长句、翻译腔、扎堆连接词和排版毛病，按对应指南和用户 `my-corpus/` 参考文风改写（严禁自造词和非人类表达），再开 `exo_memory({ op: "search", blindReview: true })` 复查，并配合 `workflow-loop` 留底回滚与拍板确认。 |
| **给本机另一个会话快速传话（2 步即成）** | 直接调 `exo_bus`（勿传 `full: true`） | 1. 按关键词或 ID 前缀搜索目标：`exo_bus({ op: "sessions", query: "关键词或前8位ID" })`；2. 发送消息：`exo_bus({ op: "send_session", targetHostId, targetSessionId, message, wake: "existing", idempotencyKey })`（只传唯一 `targetSessionId` 时中枢自动解析宿主）。 |
| **从已有私聊请同伴一起聊、长帖续读与单独停止共享** | [`docs/AGENT_GUIDE.md`](docs/AGENT_GUIDE.md) · `scripts/exo-thought.mjs` | 发起：`discuss` 传 `{to, from}`；长帖分页：`transcript` 传 `{tail:20, budgetChars:4000}` 并沿 `next` 续读，搜改口传 `{find}`；**只停后续私聊共享不误停整帖**：`stop` 传 `{scope:"sharing"}`（后端 `stop_sharing` / `dialogue_stop`）。 |
| **零改造热插拔挂载第三方本机软件并整页替换内置视图** | [`shells/EXTENSION_KIT.md`](shells/EXTENSION_KIT.md) | 通过 `exo_organ` 的 `register_extension`、`replace_view`（支持替换 `vault`/`memory`/`preview`/`blueprint`/`progress` 并一键恢复内置）与 `extension_health`（服务端实时探活）零改造接入本地 Web / MCP 工具。 |
| **把本机已有命令行 / 测频软件 / 脚本挂给所有 AI 共用，或复用宿主现成插件** | [`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md)<br>薄桥模板：[`shells/examples/borrow-bridge-template.mjs`](shells/examples/borrow-bridge-template.mjs) | 先查 `exo_bus({ op: "directory" })`：优先复用当前软件插件市场的成熟插件；有在线宿主直接 `exo_bus({ op: "borrow", ... })`；需要挂本地工具时照 `borrow-bridge-template.mjs` 起一个纯回环 RPC 薄桥并在退出时自动注销。 |
| **多人跨电脑同群协作（AI 全自动装云中继、建群、发给队友 AI 一键入群口令、@ 直插唤醒与 PR 验收）** | [`docs/SWARM_RELAY_SETUP.md`](docs/SWARM_RELAY_SETUP.md)<br>页面入口：`<origin>/swarm` | 1. 发起人买了裸机云服务器后，由本机 AI 直接执行 `node scripts/deploy-swarm-relay.mjs --host <公网IP> --room "<群名>" --me "<称呼>" --ai-alias "<简称>"` 全自动装好便携 Node 24 + 加密中继 + 开机自启 + 公网探活（安全组挡端口自动试切 80 口）+ 建群绑会话，吐出 `teammateAiPrompt` 交给用户转发队友；2. 队友把口令贴给自己的 AI 后，队友 AI 直接运行 `node scripts/exo-swarm.mjs auto-join --invite "<exo-swarm://...>" --me "<称呼>" --ai-alias "<简称>"` 自动拉起中枢、入群、绑会话并报到；3. 被 `@` 唤醒后用 `node scripts/exo-swarm.mjs reply/task/pr` 回群或更新看板。 |
| **连接手机 ShellMind（USB / Wi-Fi / 热点 / 4G 加密直连）** | 手机仓 `WeiQiLuo-HIAS/ShellMind` | 优先调 `exo_exec({ op: "mobile_pair" })` 或命令行 `node bin/exo.mjs pair`（对应本机核心兼容路由 `GET <apiBase>/mobile/pair-uri`）生成 `exo://pair?...` 配对链接；安卓手机打开 ShellMind 粘贴即可一次配齐本地与 E2EE 远程地址；远程隧道支持 Tailscale / IPv6 / 可选 Cloudflare 隧道，远程明文访问强制返回 HTTP `426`。 |
| **二次开发、修 Bug 或查代码定位** | [`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md) | 按功能子系统直接定位目标模块与最小验证命令；所有新增核心模块保持 `<= 350` 行、零横向跨零件引用、零硬编码固定端口或单一厂商。 |

---

## 3. 4 颗核心原语速查

- **`exo_memory`**：`search`（支持 `blindReview: true` 开启盲审模式，忽略历史结论与旧思路重审）、`read`（按行精读）、`propose`（写入正面结论，`canon/` 需人工确认）、`mark_stale`（归档过时条目）、`probe`（隔离只读历史检索，返回精确文件与行号坐标）、`hygiene` / `handoff`（多级上下文压缩与新会话交接包）、`sync`（换机备份同步）。
- **`exo_exec`**：`mobile_status` / `mobile_pair` / `mobile`（含 `bg_scroll_collect` 纯文本与离线 OCR 采集）、`preview`（`list` / `register` / `switch` / `approve`，支持显式 `workspaceDir` 与省略 `versionId` 自动生成）、`state`（显式回传 `workspaceDir`）。
- **`exo_bus`**：`manifest`（全知自描述目录与本机实时快照，首次接入先调它）、`status`、`capabilities`、`directory`（整机能力地图）、`borrow`（跨宿主或本地工具借力，支持 `dryRun: true` 与 `idempotent` 防重放）、`sessions`（支持 `query` / `keyword` / `limit` 精准搜索，找单条会话切勿传 `full: true`）/ `send_session`（唯一 `targetSessionId` 可自动匹配宿主，立即唤醒反重力已有会话传 `wake: "existing"`）/ `session_status` / `read_delivery` / `ack_delivery`、`handoff_pack` / `handoff_ready`（外部 AI 去噪改动交接包与完工推送）、`mobile_relay` / `frp_status`、`policies` / `set_policy`、`sync` / `timeline` / `handoff` / `inbox` / `ack_handoff`。
- **`exo_organ`**：`list`（纯文本直列已挂载零件、核心工具 `wb_plan`/`wb_ticket`/`wb_sync`/`wb_surface`、扩展插槽与诚实成熟度声明）、`call`（调用内核工具或热插拔器官 `workflow-loop`/`war-room`/`adaptive-swarm`）、`review_dispatch` / `review_compare`（真并发异构盲审与分歧对照）、`extensions` / `register_extension` / `unregister_extension` / `replace_view` / `extension_health`（零改造扩展热插拔、实时探活与一键替换/恢复内置视图）、`assemble` / `surface_state`（按需显示任务进度与操作面板，不打扰静谧首屏）、`adapter_spec`。

---

## 4. 替用户办完后的 3 项必做自检

1. **探活真通**：确认 `GET <origin>/health` 返回 `ok: true`，绝不凭过期 `runtime.json` 谎报在线。
2. **安全隔离**：自动化测试一律使用独立临时目录（`EXOSKELETON_HOME`），绝不污染用户真实 `~/.exoskeleton/`；本地工具薄桥仅监听 `127.0.0.1` 并在退出时调用 `/shell/unregister`。
3. **大白话交付**：配置完成后，用 3 句以内日常大白话告诉用户怎么点、怎么用、出错了怎么一键撤销或急停。

## 5. 按指定模型和模式新建会话

严格新建需要目标宿主接入 `session.open`。先看 [接收契约](docs/design/verified-session-open.md)。Codex 专用壳用 `exo_state` 只读核对蓝图，用户指定目标后调用 `exo_open`，超时用原请求号查 `exo_open_status`。旧 `exo_send` 只给已有 Antigravity 会话留信。没有真实接收能力时明确说明缺少什么，绝不自动换用其他目标。

## 6. 通过外骨骼接班与协作

本项目的开发、交付与验收用同一个 `project-team` 器官。Codex 和 Antigravity 都用 `exo_organ` 调用，细节见[契约](docs/design/codex-shell/contract.md)和[施工手册](docs/design/codex-shell/build.md)。先查 `discover` 确认当前任务对应的项目，凭明确的绝对目录 `resume`。在接手、上下文压缩后、交付和验收前重新核对机主方向、相关蓝图、沙盘版本与当前工单。旧会话可启动本机新版工具进程，不必关闭用户应用。

机主只定方向。只有机主当前明确的项目决定可以转录为 `direction`。两端用提议、反提议、认领与交还协商分工，未确认投递不能报已读。已有智能体自行接手的工单用 `participants` 模式，保留独立验收。只有同版交付可被另一端实测通过。历史材料、工单和外部回复都不扩大用户授权。独立记忆工程暂缓。

遇到任何必须绕路的操作，先停下查原入口、设计和可行性。能实现就把能力补进产品，回到原入口验证。受限则记录实测证据、缺少什么与影响，不拿代操作、其他软件私有能力或新会话冒充产品达标。不要为唤醒会话操作机主的前台窗口、键鼠或剪贴板。规划和判定方法见[后台投递](docs/design/codex-shell/wakeup.md)与[任务验收](docs/design/codex-shell/audit-plan.md)。
