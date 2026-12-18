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
- **启动/上线时登记**：`POST <apiBase>/shell/register`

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
| **`exo_memory`** | 我的记忆搜索、按行精读、增量演进与隔离探针 | `op: "search" \| "read" \| "propose" \| "probe"` + `query / path / range / content` | `POST /api/workbench-v2/tool`（当前内核工具：`wb_vault`；状态快照：`GET /api/workbench-v2/state`） |
| **`exo_exec`** | 物理隔离沙盒、合并预演、连接手机操控与可视化预览推送 | `op: "sandbox" \| "merge" \| "mobile" \| "preview"` + 目标载荷 | `POST /api/workbench-v2/tool`（当前内核工具：`wb_ticket`、`wb_python`、`wb_remote`、`wb_surface`）；面板控制：`POST /api/workbench-v2/surface` |
| **`exo_bus`** | 跨宿主公共事件流、线程发消息与实时订阅 | `op: "post" \| "read" \| "subscribe"` + `threadId / text / scope` | 实时事件流：`GET /api/workbench-v2/events`（SSE）；协同工具：`POST /api/workbench-v2/tool`（`wb_sync`） |
| **`exo_organ`** | 发现、启停与调用热插拔扩展器官（所有新玩法总闸口） | `op: "list" \| "call"` + `organId / args` | 零件清单：`GET /api/workbench-v2/parts`；配置与开关：`GET \| POST /api/workbench-v2/config`；调用：`POST /api/workbench-v2/tool` |

### 中枢常用 HTTP 路由速查

| 路由 | 方法 | 用途 |
| :--- | :--- | :--- |
| `/health` | `GET` | 探活与获取 `pid / version / origin / apiBase / uiUrl` |
| `/` | `GET` | 独立浏览器离线控制台（含 `/vendor/*` 本地静态资源，无外网 CDN 依赖） |
| `/api/workbench-v2/adapter-spec` | `GET` | 实时自适配契约与端点清单 |
| `/api/workbench-v2/capabilities` | `GET` | 查询核心能力、当前在线薄壳列表与合并后的 `effectiveCapabilities` |
| `/api/workbench-v2/shell/register` | `POST` | 注册或更新薄壳信息（幂等） |
| `/api/workbench-v2/shell/unregister` | `POST` | 薄壳退出/停用时注销 |
| `/api/workbench-v2/state` | `GET` | 获取当前工作区状态、零件、面板与可用工具清单 |
| `/api/workbench-v2/events` | `GET` | SSE 实时事件流（含 `shell.updated` 等事件） |
| `/api/workbench-v2/tool` | `POST` | 统一转发工具调用：`{ "name": "...", "args": {}, "actor": "..." }` |
| `/api/workbench-v2/surface` | `POST` | 打开/聚焦/关闭工作台可视化面板 |
| `/api/workbench-v2/parts` | `GET` | 列出已加载的核心零件与扩展器官 |
| `/api/workbench-v2/config` | `GET \| POST` | 读取或更新外骨骼配置 |
| `/api/workbench-v2/client-bundle.js` | `GET` | 获取浏览器端可嵌入面板静态包 |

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
