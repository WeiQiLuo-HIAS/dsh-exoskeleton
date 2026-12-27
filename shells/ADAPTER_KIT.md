# 外骨骼自适配教具（`ADAPTER_KIT.md`）

## 1. 给普通用户的一句话用法

想把你正在用的任意新 AI 软件接进本机外骨骼？不用自己翻文档或改配置文件——直接把这一页发给那个软件里的 AI，然后说一句：

> **“照这份说明，把我当前用的这个软件接进本机外骨骼，做完后顺手帮我跑一遍自检。”**

接通之后，你电脑上的所有 AI 软件（DSH、Antigravity、Cursor、Claude Code、终端 CLI 或任何新出的工具）就会连到同一台本机外骨骼中枢，共用同一份记忆、工作区沙盒、预览、连接手机和扩展器官。

---

## 2. 脊柱发现与心跳极简协议（4 步闭环）

外骨骼本机中枢是**单实例本地 HTTP/SSE 服务**，只监听回环地址（`127.0.0.1`），默认把运行信息写在 `~/.exoskeleton/runtime.json`。

任意宿主薄壳接入时，只需按顺序走完下面 4 步：

### 第 1 步：读运行时发现文件
读取 `~/.exoskeleton/runtime.json`（允许通过环境变量 `EXOSKELETON_HOME` 覆盖目录，测试场景必须传独立临时路径）：

```json
{
  "version": 1,
  "pid": 12345,
  "host": "127.0.0.1",
  "port": 43120,
  "origin": "http://127.0.0.1:43120",
  "apiBase": "http://127.0.0.1:43120/api/workbench-v2",
  "uiUrl": "http://127.0.0.1:43120/",
  "activeWorkspaceDir": "/path/to/workspace",
  "shells": {}
}
```

- **非侵入模式（推荐默认）**：只读检查 `runtime.json`。文件不存在时静默降级，不报错、不阻塞宿主。
- **按需拉起模式**：需要由薄壳自动拉起中枢时，直接复用仓库里的 `daemon/ensure-daemon.mjs`（`ensureExoskeletonDaemon()`），内置文件原子锁与并发去重，确保整台电脑只起 1 个中枢实例；或者直接运行 `node daemon/server.mjs`。

### 第 2 步：快速探活（防陈旧文件假绿灯）
拿到 `origin` 后，向 `GET <origin>/health` 发一次短超时请求（建议 350ms）：

```json
{
  "ok": true,
  "pid": 12345,
  "version": "0.6.0",
  "origin": "http://127.0.0.1:43120",
  "apiBase": "http://127.0.0.1:43120/api/workbench-v2",
  "uiUrl": "http://127.0.0.1:43120/",
  "standalone": true
}
```

只有收到 HTTP 200 且 `ok === true` 才算中枢在线；超时或拒绝连接说明 `runtime.json` 是上次异常退出留下的旧文件，必须当作离线处理。

### 第 3 步：能力登记与退出注销
- **启动/上线时登记**：`POST <apiBase>/shell/register`（也可直接导入宿主中立通用桥 `shells/core-bridge.mjs` 的 `createExoskeletonShellBridge`，默认 `capabilities: []`，零私有权限虚报）。注册回执中的 `discovery` 字段会直接给出常用端点、工作区直达链接模板、核心工具与无原生侧栏时的浏览器降级路径。

```json
{
  "hostId": "your-host-id",
  "hostName": "你的宿主软件名",
  "version": "1.0.0",
  "workspaceDir": "/path/to/current-workspace",
  "pid": 23456,
  "capabilities": ["ui.embedPane", "hook.observeTurn"],
  "callbackUrl": "http://127.0.0.1:50000/callback"
}
```

- **停用/退出时注销**：`POST <apiBase>/shell/unregister`

```json
{
  "hostId": "your-host-id"
}
```

中枢会自动聚合所有在线薄壳的能力并集，实时更新 `~/.exoskeleton/runtime.json`，并通过 `GET <apiBase>/capabilities` 和 SSE 事件流（`GET <apiBase>/events` 的 `shell.updated` 事件）通知各方。

### 第 4 步：拉取实时自适配契约
动笔写胶水前，优先查一次实时接口：

```text
GET <apiBase>/adapter-spec
```

它会返回当前运行版本中枢的完整端点表、4 个对接焊点说明、支持的能力位说明与样板路径。

> **本地安全网关规则**：中枢所有控制接口仅放行本机回环直连（`127.0.0.1` / `::1`），会自动拦截带代理头（`x-forwarded-for`、`x-real-ip`、`forwarded`）或跨源 `Origin` 的请求。Node/Python 薄壳直接发本机 HTTP 请求即可，不要额外伪造 `Origin`。

---

## 3. L1 / L2 / L3 三级接入边界与能力自报字段表

不同 AI 软件开放的扩展口不一样，外骨骼按“有啥用啥、缺啥中枢自动补位”分成三级，**不需要为了适配强行魔改宿主**：

| 级别 | 适用宿主形态 | 薄壳要做什么 | 缺失能力时中枢如何无损补位 |
| :--- | :--- | :--- | :--- |
| **L1 满血原生壳** | 支持原生插件/侧栏/生命周期钩子的软件（如 DSH、Antigravity、VS Code 系、OpenCode） | 写一个极薄原生插件：发现中枢 → 登记本宿主真实能力 → 透传工具调用 → 挂载侧栏/钩子 → 退出注销 | 只接宿主原生支持的项；未申报的项自动降级，绝不硬插脆弱 DOM |
| **L2 标准 MCP 壳** | 支持 MCP（Streamable-HTTP 或 stdio）的软件（如 Cursor、Claude Desktop、各类 MCP 客户端） | 接入中枢 MCP 桥或薄转发 4 颗原语，向 `/shell/register` 申报实际可用能力 | 没有原生侧栏时，直接用独立浏览器打开中枢提供的 `uiUrl`（零 CDN 离线界面） |
| **L3 纯 CLI 兜底** | 只有终端命令或脚本能力的受限环境 | 用极薄命令直接读写 `runtime.json` 并调用 `<apiBase>/tool`、`<apiBase>/state`，或直接读写 `~/.exoskeleton/` | 通过终端命令行和本地网页控制台配合完成全部工作 |

### 能力自报字段表（有哪项报哪项，严禁虚报）

薄壳在 `POST /api/workbench-v2/shell/register` 的 `capabilities` 数组中申报字符串列表。下面是核心标准能力位及当前 `adapter-spec` 中的兼容细粒度位：

| 能力位 ID | 含义 | 适用宿主举例 | 缺失时的优雅降级 |
| :--- | :--- | :--- | :--- |
| `ui.embedPane`（兼容名：`ui.sidePane`） | 可在宿主原生右侧栏或面板中内嵌外骨骼界面 | DSH 原生右侧栏、Antigravity MCP App `aux_pane`/`global` | 自动退回独立浏览器访问 `uiUrl` |
| `ui.inputDock` | 可在对话框上方提供空闲 0 像素、有活显形的轻提示把手 | DSH `conversation.input.dock` | 不显示输入框把手，改由侧栏或网页台面呈现 |
| `hook.observeTurn` | 可无感监听对话回合、流式输出、工具调用或后台作业事件 | DSH Cordis 生命周期钩子、Antigravity Plugin Hooks | 不做后台盲轮询，改为按需拉取与工具回执更新 |
| `session.wake`（兼容名：`host.spawnSession`） | 可拉起或主动唤醒宿主内的子会话/后台对话 | DSH `sessionController`、Antigravity 后台对话 | 改由外部 ACP / 独立进程执行或等待人工触发 |
| `guard.confineTools`（兼容名：`host.confineTools`） | 可在宿主工具层对不同角色物理屏蔽越权工具 | DSH `agent/created` + `tools.restrict` | 仅在脊柱侧执行基础守卫，不假装具备宿主层物理隔离 |
| `guard.cuaGuard`（兼容名：`host.cuaGuard`） | 可感知人工键鼠活动并拦截桌面自动操作冲突 | DSH `cua/operation-submit` + `cua-activity` | 关闭桌面自动让路联动，不影响其他功能 |
| `chat.sendMessage` | 允许从外骨骼面板把一条指令发回主对话 | DSH `sessions.sendMessage`、Antigravity `app.sendMessage` | 界面退回“一键复制提示词” |
| `chat.attachContext` | 允许向下一句对话轻量附加只读上下文 | DSH `systemPrompt.section`、Antigravity `app.updateModelContext` | 改由模型主动调检索工具按需读取 |

---

## 4. 脊柱 4 颗正交原语约定与 `/api/workbench-v2/*` 路由对照

为了不往模型上下文里塞几十个胖工具、也不因频繁增删工具破坏前缀缓存，外骨骼面向模型收敛为**固定 4 颗正交原语**。新薄壳暴露工具时应尽量收敛到这 4 颗（或薄映射到底层中枢统一路由）：

| 脊柱原语 | 职责边界 | 极简参数形态 | 当前中枢实盘路由 / 底层映射 |
| :--- | :--- | :--- | :--- |
| **`exo_memory`** | 三轨无向量纯文本记忆、盲审检索、历史钻取、长期偏好与单次事实物理分层、上下文减脂、切窗与换机同步 | `op: "search" \| "probe" \| "read" \| "tree" \| "propose" \| "mark_stale" \| "save_preference" \| "list_preferences" \| "revoke_preference" \| "save_ephemeral" \| "recall_recipe" \| "sync" \| "hygiene" \| "handoff"` | `POST /api/exoskeleton/mcp`；REST：`/api/exoskeleton/memory/*`；旧中枢降级 `POST /api/workbench-v2/tool`（`wb_vault`） |
| **`exo_exec`** | 中枢实时状态、单项目现场一键恢复、手机 ShellMind 后台副屏与配对、预览管理、成品文件人类手改防覆盖守卫 | `op: "state" \| "project_resume" \| "mobile_status" \| "mobile_pair" \| "mobile" \| "preview" \| "artifact_track" \| "artifact_check"` + 显式 `workspaceDir` | `POST /api/exoskeleton/mcp`；`/api/exoskeleton/project/resume`、`/api/exoskeleton/artifact/track\|check`、`/api/exoskeleton/mobile/*`、`POST /api/workbench-v2/tool`（`wb_plan` / `wb_mobile`） |
| **`exo_bus`** | Agent 全知自描述目录、健康与能力目录、跨宿主借力、全机跨软件列会话与定向发消息/借模型、一键外部 AI 改动交接包与完工推送、公网 frp E2EE 双向手机中转、按需多工作区客观状态快照、待决稍后再看、调度/专注时段/不额外花钱边界、共享时间线与非侵入交接便笺 | `op: "manifest" \| "status" \| "capabilities" \| "directory" \| "borrow" \| "sessions" \| "send_session" \| "session_status" \| "handoff_pack" \| "handoff_ready" \| "mobile_relay" \| "frp_status" \| "overview" \| "snooze_question" \| "policies" \| "set_policy" \| "check_policy" \| "notify_policy" \| "quiet_digest" \| "sync" \| "timeline" \| "handoff" \| "inbox" \| "ack_handoff"` | `/api/exoskeleton/agent/manifest`、`/api/exoskeleton/sessions*`、`/api/exoskeleton/handoff/*`、`/api/exoskeleton/remote/frp/*`、`/api/exoskeleton/mobile/relay/*`、`/api/exoskeleton/workspaces/overview`、`/api/exoskeleton/questions/snooze`、`/api/exoskeleton/policies*`、`/api/exoskeleton/bus/handoff*`、`/api/workbench-v2/bus/borrow`、SSE `/api/workbench-v2/events` |
| **`exo_organ`** | 发现零件/扩展与内置诚实成熟度清单、调用内核工具（`wb_plan`/`wb_ticket`/`wb_submit` 成品可达性门禁/`wb_review` 独立验收与自动返工）与热插拔器官（`workflow-loop`/`war-room`/`adaptive-swarm`）、按需界面装配、异构并发盲审调度与分歧对照、万能扩展注册 | `op: "list" \| "call" \| "adapter_spec" \| "assemble" \| "surface_state" \| "review_dispatch" \| "review_compare" \| "extensions" \| "register_extension" \| "unregister_extension"` | `/api/exoskeleton/organ/call`、`/api/exoskeleton/surface/*`、`/api/exoskeleton/review/dispatch\|compare`、`/api/exoskeleton/extensions*`、`/api/workbench-v2/parts` |

### 中枢常用 HTTP 路由速查

| 路由 | 方法 | 用途 |
| :--- | :--- | :--- |
| `/health` | `GET` | 探活与获取 `pid / version / origin / apiBase / uiUrl` |
| `/` | `GET` | 独立浏览器离线控制台（平时 0 噪音，仅在有真实待决/分歧/便笺时浮现卡片；无外网 CDN 依赖） |
| `/api/exoskeleton/agent/manifest` | `GET` | Agent 全知自描述目录：单次请求获取全部原语、意图映射、内置与扩展成熟度及本机实时能力/策略/撤回全景 |
| `/api/workbench-v2/adapter-spec` | `GET` | 实时自适配契约、端点清单与内置能力诚实成熟度声明 |
| `/api/workbench-v2/capabilities` | `GET` | 查询核心能力、当前在线薄壳列表与合并后的 `effectiveCapabilities` |
| `/api/workbench-v2/shell/register` | `POST` | 注册或更新薄壳信息（幂等） |
| `/api/workbench-v2/shell/unregister` | `POST` | 薄壳退出/停用时注销 |
| `/api/workbench-v2/state?workspaceDir=<路径>` | `GET` | 获取指定项目工作区的实时蓝图、沙盒预览列表、工单看板、共享时间线与可用工具清单（无效路径或 `sessionId` 冲突直接报错，不静默回退） |
| `/api/workbench-v2/workspaces` | `GET` | 列出当前中枢已挂载的全部项目工作区、活动目录与蓝图/预览/工单计数 |
| `/api/exoskeleton/project/resume?workspaceDir=<路径>` | `GET` | 单项目现场一键恢复（原目标、上次决定、待决问题、已验收成品与下一步，严格单项目隔离） |
| `/api/exoskeleton/workspaces/overview` | `GET` | 按需读取各工作区当前客观状态快照（不常驻打扰人类界面，供 AI 或扩展面板按需汇总） |
| `/api/exoskeleton/questions/snooze` | `POST` | 待决事项标记「稍后再看」或恢复提醒（不改优先级、不关闭问题） |
| `/api/exoskeleton/policies` | `GET \| POST` | 可查可改可撤回的调度规则、专注时段免打扰与「不额外花钱」费用边界 |
| `/api/exoskeleton/handoff/pack \| /emit-ready \| /ready \| /ack-ready` | `GET \| POST` | 一键生成去噪脱敏外部 AI 改动交接包（`copyText`），以及发送/查询/消解大阶段完工高价值桌面浮岛交接卡 |
| `/api/exoskeleton/remote/frp/*` 与 `/api/exoskeleton/mobile/relay/*` | `GET \| POST` | 阿里云/自建公网 frp 加密隧道配置与一键部署脚本（受限门卫 426 硬隔离）+ 经 `exo-e2ee-v1` 严格白名单实现的 4G/5G 电脑反控手机双向中转 |
| `/api/exoskeleton/review/dispatch` | `POST` | 异构并发盲审调度：向至少 2 个独立宿主模型或扩展器官发盲态评审并自动反回音壁对照 |
| `/api/exoskeleton/review/compare` | `GET \| POST` | 防同模型演双簧的多方独立复核分歧对照（有真分歧并列交人定案，不投票代决） |
| `/api/exoskeleton/artifact/track \| /check` | `POST` | 登记成品哈希并检测人类手改，物理阻止旧任务覆盖人类定稿 |
| `/api/exoskeleton/extensions` | `GET \| POST` | 查询/热注册自定义视图（`view`）、工具（`tool`）与器官（`organ`）及内置成熟度清单 |
| `/api/workbench-v2/events` | `GET` | SSE 实时事件流（支持 `?workspaceDir=` 过滤；含 `shell.updated`、`blueprint.updated`、`preview.updated`、`ticket.*`、`bus.borrow` 等事件） |
| `/api/workbench-v2/tool` | `POST` | 统一转发工具调用：`{ "name": "wb_plan", "args": {...}, "workspaceDir": "<项目绝对路径>", "actor": "<你的宿主ID>" }`（`name` 兼容别名 `tool`，`args` 兼容别名 `payload`） |
| `/api/exoskeleton/mcp` | `POST` | 原生 Streamable-HTTP MCP 入口（支持 MCP 的客户端可直接挂载 4 颗正交原语） |
| `/api/workbench-v2/surface` | `POST` | 打开/聚焦/关闭工作台可视化面板 |
| `/api/workbench-v2/parts` | `GET` | 列出已加载的核心零件与扩展器官 |
| `/api/workbench-v2/config` | `GET \| POST` | 读取或更新外骨骼配置 |
| `/api/workbench-v2/client-bundle.js` | `GET` | 获取浏览器端可嵌入面板静态包 |

---

## 4.5 跨软件交流、共写蓝图/沙盒与「大脑+手脚」双向注册规范

当一台电脑上同时运行多款 AI 软件（例如 GPTwork / Codex、Antigravity、DSH 等）并协作同一个项目时，新薄壳按以下统一契约接入即可实现**跨软件共享蓝图、共看沙盒、时间线互聊以及双向主动唤醒**：

### 1. 读写同一项目的蓝图、沙盒与共享时间线（务必显式传 `workspaceDir`）
每次面向具体工程读写状态，请求体或查询参数务必带上同一项目绝对路径 `workspaceDir`（防止落进默认工作区；完整端到端蓝图、沙盒与工单示范见 [`shells/BLUEPRINT_KIT.md`](BLUEPRINT_KIT.md)）：

- **读取项目全景（蓝图节点 + 沙盒预览 + 工单 + 共享时间线）**：
  ```text
  GET <apiBase>/state?workspaceDir=<URL编码的项目绝对路径>
  ```
- **写蓝图草稿、正式章节或留评审批注（`wb_plan`）**：
  ```json
  POST <apiBase>/tool
  {
    "name": "wb_plan",
    "workspaceDir": "C:\\path\\to\\project",
    "actor": "gptwork",
    "args": {
      "action": "annotate",
      "nodeId": "目标蓝图章节ID",
      "text": "来自另一个 AI 软件的评审意见或补充方案"
    }
  }
  ```
  `action` 支持：`overview`（总纲与红线）、`commit`（写入/更新章节 `node: { id, title, summary, parentId?, previewVersionId? }`）、`remove`（删除章节）、`draft`（发草稿）、`adopt_draft` / `discard_draft`（收纳或丢弃草稿）、`annotate`（给已有章节留批注）、`preview`（沙盒预览管理）。
- **登记并切换沙盒预览原件（`wb_plan` `action="preview"`）**：
  - 沙盒文件必须位于项目工作区的普通路径下（禁止 `.git`/`.env` 等敏感目录与越界路径），登记时可传可读 `versionId`，省略时会自动按文件名和时间戳生成安全合法的 `versionId`：
  ```json
  POST <apiBase>/tool
  {
    "name": "wb_plan",
    "workspaceDir": "C:\\path\\to\\project",
    "actor": "gptwork",
    "args": {
      "action": "preview",
      "op": "register",
      "versionId": "design-proposal-v1",
      "kind": "web",
      "filePath": "docs/design-preview.html",
      "label": "交互设计预览 v1"
    }
  }
  ```
  `kind` 支持 `web` / `markdown` / `images` / `table`；`op` 支持 `list` / `register` / `switch` / `approve`。返回体附带 `workbenchUrl`（`/?workspaceDir=...`）与 `previewUrl` 直达链接。
- **向共享时间线发跨软件留言（供其他 AI 软件读取或回应）**：
  ```json
  POST <apiBase>/tool
  {
    "tool": "wb_sync",
    "workspaceDir": "C:\\path\\to\\project",
    "actor": "gptwork",
    "args": {
      "to": "@antigravity",
      "topic": "design-review",
      "message": "我已把评审意见和沙盒预览写入该项目，请查看并回复。"
    }
  }
  ```

### 2. 注册为双向可唤醒宿主（`callable: true`）并平等声明「大脑 + 手脚」
想让本机其他 AI 软件（如反重力或 DSH）可以通过外骨骼主动向你发消息或借用你的模型与工具，只需在薄壳内起一个仅监听 `127.0.0.1` 随机端口的本地 HTTP 回调服务，并在 `POST <apiBase>/shell/register` 时声明 `callbackUrl` 与 `provides`：

```json
{
  "hostId": "your-host-id",
  "hostName": "你的 AI 软件名称",
  "version": "1.0.0",
  "workspaceDir": "C:\\path\\to\\project",
  "pid": 23456,
  "capabilities": ["session.wake", "chat.sendMessage"],
  "callbackUrl": "http://127.0.0.1:51234/exoskeleton/command",
  "provides": [
    {
      "id": "host.delegate",
      "label": "委托本软件处理任务或跨软件讨论",
      "mode": "command",
      "endpoint": "http://127.0.0.1:51234/exoskeleton/command"
    },
    {
      "id": "llm.chat",
      "label": "提供本软件在线模型思考与评审能力",
      "description": "可声明本宿主可用模型，供其他在线软件按需借脑",
      "mode": "rpc",
      "endpoint": "http://127.0.0.1:51234/exoskeleton/borrow"
    }
  ]
}
```

- 注册后立刻验证 `GET <apiBase>/capabilities/directory`，确认你的 `hostId` 出现在 `hosts` 中且 `callable: true`，同时出现在 `borrowable` 清单中。
- 当另一款软件发起 `POST <apiBase>/bus/borrow` 时，你的本地回环端点将收到 `{ capability, action, args, task, fromHost }`（`rpc` 模式）或 `{ text, fromHost, workspaceDir }`（`command` 模式），由你的薄壳翻译为本软件的原生对话或模型调用并返回 `{ "ok": true, "reply": "...", "data": {} }`。
- 如果本宿主支持列出既有会话并定向收发消息（或按模型拉起新会话），在 `provides` 中额外声明两条标准回环 RPC 端点即可自动纳入全机跨软件会话总机（`GET /api/exoskeleton/sessions` 与 `POST /api/exoskeleton/sessions/send`）：
  - `{ "id": "session.list", "mode": "rpc", "endpoint": "http://127.0.0.1:<port>/.../sessions" }` → `GET` 返回 `{ "ok": true, "sessions": [{ "id", "title", "workspaceDir", "model", "runState" }], "models": [{ "provider", "id", "label" }] }`
  - `{ "id": "session.sendMessage", "mode": "rpc", "endpoint": "http://127.0.0.1:<port>/.../sessions/send" }` → `POST` 接收 `{ "sessionId?", "mode": "existing" | "new", "model?", "message", "waitForReply?", "fromHost", "workspaceDir?" }`，返回 `{ "ok": true, "created": boolean, "sessionId", "model?", "reply?" }`
- 如果本宿主当前暂不支持外部程序直接唤醒已有窗口（只能人工驱动或会话内主动拉取），则**不要虚报 `callbackUrl`**，诚实保持 `callable: false`，通过「读写同一 `workspaceDir` 的蓝图批注 + 非侵入交接便笺 `POST /api/exoskeleton/bus/handoff` + `wb_sync` 共享时间线 + 订阅 SSE `/events`」完成异步零丢消息协作；待你把唤醒回调接通后再升级为全自动双向互聊。

---

## 5. 双样板实盘对照索引

写新薄壳时，不用凭空想象，直接对照仓库里一软一硬两套官方样板：

| 对比维度 | 样板 A：DSH 原生薄壳（`shells/dsh/`） | 样板 B：Antigravity 原生薄壳（`shells/antigravity/`） |
| :--- | :--- | :--- |
| **宿主扩展体制** | Cordis 插件（`loader/index.js` + 客户端叠加包 `client/index.js`） | Antigravity 原生 Plugin（`plugin.json` + `mcp_config.json` + MCP App 侧栏/工具薄桥） |
| **关键目录与文件** | `shells/dsh/index.mjs`（薄壳协同桥）、`shells/dsh/README.md`、`shells/dsh/dsh-shell.test.ts`、`loader/index.js`（挂载/卸载接缝） | `shells/antigravity/plugin.json`、`mcp_config.json`、`server/mcp-server.mjs`（薄转发桥）、`ui/app.html`（单文件 MCP App）、`skills/exoskeleton/SKILL.md`、`test/mcp-server.test.mjs` |
| **中枢发现策略** | 默认非侵入只读探活（`readRuntimeInfo` + `probeDaemonHealth`），设置 `autoStartDaemon: true` 或 `EXOSKELETON_DAEMON=1` 时调用 `ensureExoskeletonDaemon` | 启动或首次调工具时复用 `ensureExoskeletonDaemon` 拿到唯一 `apiBase` / `uiUrl`，绝不起第二个中枢 |
| **申报能力重点** | `ui.embedPane`、`ui.inputDock`、`hook.observeTurn`、`session.wake`、`guard.confineTools`、`guard.cuaGuard` | `ui.embedPane`（`ui.sidePane`）、`chat.sendMessage`、`chat.attachContext`（以及宿主实测支持的钩子/会话能力） |
| **界面承载方式** | 复用 DSH 官方右侧边栏与输入框上方 0px 把手，老宿主自动回退浮窗 | 借宿主原生侧栏（`aux_pane` / `global`）呈现预览/手机/控制台，无侧栏时直跳 `uiUrl` |
| **典型踩坑提示** | ① 新版 Cordis 移除了字符串属性 `ctx.root`，须走 `Symbol.for("cordis.root")`；② 单测跑 `loader/index.js` 时绝不能去碰真实 `~/.exoskeleton/runtime.json`；③ 空闲界面必须 0 像素，不侵入宿主原生顶栏和输入框 DOM | ① 薄壳只做发现、能力申报和请求转发，不要把业务状态写进插件私有目录；② 工具名与参数保持极简稳定，避免击穿模型前缀缓存；③ 进程退出前务必调用 `/shell/unregister` 释放登记 |

---

## 6. 写完薄壳后的 4 条验收自检标准

任何 AI 模型替新宿主写完薄壳后，必须逐条实证跑过下面 4 关，不能只看代码觉得“应该能跑”：

1. **绝不假绿灯**：
   - 先在不启动独立中枢（或指向一个已关闭端口的过期 `runtime.json`）的情况下启动薄壳，确认它如实降级为离线状态、不抛未捕获异常、也不凭旧文件谎报在线；
   - 再启动一个临时独立中枢，确认 `GET /api/workbench-v2/capabilities` 里真实出现你的 `hostId` 与完整 `capabilities`。
2. **绝不污染宿主配置与用户真实目录**：
   - 不改写宿主内部核心代码，不在原生聊天顶栏或输入框里塞常驻按钮；
   - 所有自动化测试必须使用系统临时目录下的独立 `runtimeFilePath` / `homeDir`，跑完后用户真实的 `~/.exoskeleton/` 字节不变。
3. **零阻塞、容错且零定时轮询**：
   - 中枢未启动或接口超时（350ms–800ms）时立即静默降级，绝不卡住宿主启动、输入或关闭；
   - 依赖生命周期钩子（上线、切工作区、卸载）与 SSE `/events` 同步状态，严禁写高频 `setInterval` 盲轮询。
4. **退出干净注销且零残留进程**：
   - 宿主插件卸载或进程退出时自动调用 `POST /api/workbench-v2/shell/unregister`，确认 `/capabilities` 与 `runtime.json` 中你的 `hostId` 立刻消失，且不影响同一中枢上其他在线薄壳；
   - 如果测试或脚本自行拉起了临时中枢，退出后确认后台无残留 `daemon/server.mjs` 进程。

---

## 7. 跨宿主能力借力与生态复用指引

宿主薄壳接通中枢后，不仅共享我的记忆、连接手机与预览，还可以通过中枢的跨宿主能力借力总线互相借用在线能力，或接入本机已有命令行工具：

- **申报可借能力**：在 `POST /api/workbench-v2/shell/register` 中可选附带 `provides` 数组（每项为 `{ id, label?, description?, mode?: "command" | "rpc", endpoint? }`，其中 `endpoint` 与 `callbackUrl` 仅接受 `http://` 本机回环地址）。
- **查询整机能力地图与生态建议**：`GET /api/workbench-v2/capabilities/directory`（在反重力内直接调 `exo_bus({ "op": "directory" })`）。
- **跨宿主或本地薄桥借力**：`POST /api/workbench-v2/bus/borrow`（在反重力内直接调 `exo_bus({ "op": "borrow", ... })`，支持 `dryRun: true` 预检）。
- **完整活教具与零依赖薄桥模板**：详见 [`shells/ECOSYSTEM_REUSE_KIT.md`](ECOSYSTEM_REUSE_KIT.md) 与 [`shells/examples/borrow-bridge-template.mjs`](examples/borrow-bridge-template.mjs)。

---

## 8. 万能热插拔扩展插槽与诚实成熟度声明（接入任意自定义面板 / 器官 / 工具）

外骨骼不写死任何面板或能力形态，也绝不把内置雏形包装成终极方案。任何用户、第三方开发者或陌生 Agent 都可以通过以下方式，在不改动外骨骼核心代码的前提下，随时接入自己的能力，甚至替代外骨骼内置的雏形界面（例如接入更强的 3D 实时文件分类预览管理面板替代基础预览器）：

### 方式 A：放一个声明 JSON 文件（永久生效）
在 `~/.exoskeleton/extensions/<你的扩展ID>.json` 写入标准清单：

```json
{
  "id": "realtime-3d-file-explorer",
  "name": "3D 实时文件分类预览面板",
  "slot": "view",
  "url": "http://127.0.0.1:4173/",
  "replaces": "preview",
  "description": "自动分类工作区文件并提供毫秒级 3D 实时预览",
  "passWorkspaceParam": true,
  "maturity": "external_plugin",
  "author": "community"
}
```

### 方式 B：运行时热注册（立刻在界面与工具中生效）
- **注册可视化视图（`slot: "view"`）**：`POST <origin>/api/exoskeleton/extensions`（或 `exo_organ(op="register_extension", ...)`，传 `persist: true` 会自动写盘持久保存）。外骨骼会在打开视图时自动附带 `?workspaceDir=<当前项目路径>&exoOrigin=<中枢地址>`，你的面板可以直接回读中枢的 `/api/workbench-v2/state`、`/api/exoskeleton/project/resume`、`/api/exoskeleton/workspaces/overview` 等全部公开接口。
- **注册任意本地工具或扩展器官（`slot: "organ"` 或 `"tool"`）**：提供本机回环 `endpoint`（仅允许 `127.0.0.1` / `localhost` / `::1`），注册后任何宿主中的 Agent 都可直接通过 `exo_organ(op="call", organId="<你的扩展ID>", action="...", args={...})` 发起调用。
- **查看所有内置能力的诚实成熟度**：调用 `GET <origin>/api/exoskeleton/extensions` 或 `exo_organ(op="list")` 即可看到每项内置能力的 `maturity`（`verified_production` 已实测稳固底座 vs `prototype` 可替换雏形）与 `honestScope` 说明。
