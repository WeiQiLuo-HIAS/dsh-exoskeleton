# 宿主焊点与自愈 SOP（HOST-SEAMS）

工作台不是独立宿主，而是焊在 **DeepSeek Harness（DSH）** 上的 7 个接缝。DSH 外骨骼工作台（`dsh-exoskeleton`）遵循**「小模型的支撑骨架，大模型的外挂工具箱，不限死任何东西」**原则：内核只保留 16 个零耦合通用工程零件、4 大核心角色、纯净 `/preview` 同源沙盘与 3 条真底线。DSH 升级时最先坏的
永远是接缝，且报错往往长得像业务 bug（例如「工单派不出去」其实是会话控制器没注入）。这份
文档只记录**接缝**：能力名、我方文件、对宿主的契约假设、官方改版的典型报错、核验命令。
内部零件业务逻辑不在此抄写；要改某个能力，请直接读对应 `parts/<id>/`。

> 一条铁律：接缝代码只做「请求转发 + 形态对齐」。任何业务判断都不该出现在这一层，否则每次
> 宿主改版都会把业务逻辑一起拖进排障现场。

## 七个焊点

| # | 能力 | 我方文件 | 宿主契约假设（已适配 DSH `0.3.0-rc.2`） | 官方改版典型报错 | 核验命令 |
|---|---|---|---|---|---|
| 1 | `tools/pre-execute` / `tools/post-execute` 钩子与桌面 CUA 事件转发 | `loader/index.js`（`parts/execution-guard/` + `parts/temporal-pulse/` + `examples/parts/desktop-cua-guard.mjs`） | `tools/pre-execute` 拦截返回标准 `{ kind: "deny", reason }`（兼容旧宿主，确保不跳过 `tools/post-execute`）；`tools/post-execute` 注入消息须带合法 `source`：`kind` 为非空字符串且 `!== "plugin"`，即 `{ kind: "workbench-sync-pulse", form: "notice", summary: "sync-pulse" }`；`try/catch` 订阅 `ctx.on("cua/operation-submit")`（转 `cua.operation`）与全局 `ctx.on("session/event")` 中 `ev?.source?.kind === "cua-activity"`（转 `cua.activity`），供可拆卸外挂 `desktop-cua-guard.mjs` 消费 | `SessionFormatError`、`Cannot read properties of undefined (reading 'kind')`、拦截后 `post-execute` 未触发、桌面让路锁收不到人工键鼠活动 | `node scripts/wb.mjs doctor \| grep loader-sync-pulse` |
| 2 | 会话创建 / 投递 / 观测 / 流式与作业活性 | `loader/host-config.js`（`createDshSessionRuntime` + `readRecentHumanMessages`）+ `loader/index.js` + `loader/web-handlers.js` | `ctx.inject(["sessionController"])` 的 `wait` / `events` / `page` / `state` 必传有效 `AbortSignal`；模型目录优先读 `modelController.catalog()`（回退 `sc.modelCatalog()`）；`selectModel` 调用前核验 `reasoningEffort` 支持；`workspaceRegistry` 优先异步 `resolveByPath(cwd)`；`sessions.get(id)` 优先异步 `await sessionObj.readEvents()`；`try/catch` 零轮询订阅 `ctx.on("agent/assistant-stream")`（仅统计 `chunk` 帧字节调 `kernel.recordStream`）与 `ctx.jobs.events.subscribe({ owners: "all" })`（转发 `output`/`progress` 调 `kernel.recordJobOutput`） | `sessionControllerReady=false`、`signal is required`、`UNSUPPORTED_REASONING_EFFORT`、`readRecentHumanMessages` 返回空数组、流式输出字节或后台作业活性未更新 | `node scripts/wb.mjs doctor \| grep session-controller` |
| 3 | 角色物理权限封闭 | `loader/host-bridge.js` + `parts/role-confinement/{index,builtin-roles}.ts` | `ctx.on("agent/created")` 拿得到 live agent；优先 `tools.view(scope)`，降级 `tools.getAll(scope)`（过滤保留名 `run_code`）；纯 `deny` 角色在列表为空或新版宿主下直接调 `tools.restrict({ deny })`（支持未来工具名），`allow` 角色与 `getAll(scope)` 求补集；纳管 `apply_patch`/`str_replace_editor`/`document_*` 与高权/CUA 工具；`GET /config` 上报真实运行态 `roleConfinementProbe` | 执行/QA 代理仍能弹窗或越权写文件、`tools.view is not a function`、`tools.restrict` 报错 `run_code`、后台代理抢占 CUA 桌面 | `node scripts/wb.mjs doctor \| grep role-confinement` |
| 4 | HTTP 路由、匿名准入与端口广播 | `loader/index.js` + `loader/web-handlers.js` + `parts/overlay-drawer/bridge.ts` + `parts/remote-commander/{self-describe.ts,companion-lazy.ts}` + `parts/blueprint-board/preview-route.ts` + `parts/session-orchestrator/{dialogue-route.ts,slot-recycle.ts}` | `ctx.inject(["webServer"])` 挂 `/api/workbench-v2/*` 必须显式声明 `auth: "anonymous"`（绕过新版默认 `auth: "required"`，交由工作台回环/Bearer/一次性短票/CSRF 护栏把关）；同时订阅 `ctx.on("webserver/index-inject")` 注入 `{ kind: "global", name: "__DSH_WORKBENCH_V2_API__", value }` 并保留 `webServer.tapIndex`；启动写 `~/.dsh/workbench-v2/runtime-endpoint.json` | 面板全白、`/config` 或 `/state` 返回 401/404、Electron 端缺少 `__DSH_WORKBENCH_V2_API__`、外部 CLI 报「未检测到运行中的工作台服务端点」 | `node scripts/wb.mjs doctor \| grep -E "endpoint-file\|http-"` |
| 5 | 外部 ACP 模型桥与多模态贴图 | `loader/host-bridge.js` + `parts/external-router/` | `ctx.inject(["llm"])` 的 `llm.registerAdapter` 注册免 API Key 本地订阅制 ACP CLI 适配器（API Key / 网关模型退让给 DSH 原生 `llm-pi-ai`「设置 → 模型」）；`imageRequestTarget` 返回 `{ width, height, maxBytes, maxImageBytes, imageTargetBytes }` 正整数；宿主审批请求可转发成原生审批卡片 | 模型下拉框无外部条目、`llmReady=false`、外部模型贴图报缺少 `maxImageBytes`/`imageTargetBytes` | `node scripts/wb.mjs doctor \| grep llm-adapter` |
| 6 | Cordis 根上下文访问与角色提示词冻结注入 | `loader/index.js` + `loader/host-config.js` + `loader/host-bridge.js` | 新版 `cordis` 移除字符串属性 `ctx.root`，必须统一通过 `ctx[Symbol.for("cordis.root")]` 与 `ctx.get(name)` 取服务（严禁访问未 `inject` 的 `.root` 属性）；`ctx.inject(["systemPrompt"])` 的 `systemPrompt.section({ name, order, text })` 在会话首次装配时冻结注入且不锁空串 | `cannot get property "root" without inject`（插件启动即崩溃未激活）、角色提示词丢失 | `node scripts/wb.mjs doctor \| grep loader-system-prompt` |
| 7 | 前端叠层、原生右侧栏、设置页与界面退让 | `client/index.js`（经 `scripts/build.mjs` 打包，源在 `parts/virtual-cursors/`，`client-overlay.js` + `client/27-native-sidebar.js` + `client/28-input-dock.js`）+ `package.json`（`dsh.client.inject`） | `package.json` 声明注入 `@deepseek-ai/dsh-client-ui-sidebar-right`；条件 `ctx.inject(["sidebarRight", "sidebarRightTabs"])` 注册 `dsh-workbench-v2.dock`（`kind: "dsh-workbench-v2"`, `keepMounted: true`, `multiple: false`），附带 `sidebarRightTabs.guide` 空侧栏导览页名片，并经 `slots.register({ name: "sidebar.right.pane.tab", key: "dsh-workbench-v2.dock" })` 嵌入官方右侧边栏（老宿主缺失该服务时静默回退 `shell.overlay` 抽屉/停靠坞）；会话首次产出预览/待审批且宽屏（`> 768px`）时在 `false -> true` 上升沿调用 `sidebarRight.openTabIn` 温和展开（切历史会话不重弹）；经 `slots.register({ name: "conversation.input.dock", id: "dsh-exoskeleton-dock", order: 25 })` 挂输入框上方单行把手（空闲返回 `null` 占 0 像素，有预览/待确认/进行中任务时显示，老宿主缺失静默忽略）；`settings.section` 挂人类可点的零件开关；`15-api.js` 兼容 `sessions.list`（`SnapshotStore`）与 `uiWorkspace`；`17-jump-api.js` 优先聚焦 `[data-composer-input]`；`26-a-host-push.js` 在原生侧栏挂载时自动归零推挤并兼容 `[data-rightbar-col]`；`19-dir-picker.js` 检测到 `uiWorkspace.listDirectory` 时退让官方目录浏览器 | 右侧栏无外骨骼标签或导览页无名片、老宿主因缺 `sidebarRight`/`conversation.input.dock` 报错、切历史会话重复弹屏、空闲时输入框上方出现多余占位、右下角无胶囊、输入框聚焦失效、停靠坞与原生侧栏双重推挤或遮挡主聊区 | `node scripts/wb.mjs doctor \| grep -E "client-overlay\|active-kernel"` |

**静态外壳 vs 热更内核**（焊点 4 的附带纪律，最容易被误解）：

- 改 `loader/*`（以及宿主声明 `package.json` / `cordis.patch.yml`）：属于**静态外壳**，必须**重启一次 DSH** 才生效；
- 改 `parts/*`、`core/*` 或前端叠层（`parts/virtual-cursors/client/*` 构建出的 `client/index.js`）：属于**热更内核与热更前端包**，构建后通过 `POST /config` / `wb_reload(hot)` / `client.reload` 在原地原子换新（已正式移除 `candidate-<id>` 双内核共驻机制与 `ticket.draft.field` 假打字动画），工具句柄与页面草稿不断链。
- **`toDshParameters` 数组 `items` 强类型接缝契约**（`loader/host-config.js`）：向 DSH `defineTool` / OpenAI / Gemini 兼容层注册工具 Schema 时，所有 `type: "array"` 参数必须通过 `normalizeArrayItems` 规范化为非空强类型 `items`（缺失、`{}` 或非标准 `type: "json"` 统一回退 `{ type: "string" }`；`type: "object"` 补齐 `additionalProperties: true`；嵌套数组与 `oneOf` 递归规范化），严禁向宿主吐出空 `{}` 或 `{ type: "json" }` 导致模型工具 Schema 校验失败。
- **`wb_reload` 非自锁热切契约**（`loader/bootloader.js`）：`callTool(toolName, ...)` 执行期间仅对非 `wb_reload` 工具递增 `inFlight` 并在 `finally` 唤醒 `drainWaiters`，确保 `wb_reload(hot)` 内部调用 `reload() -> swapTo() -> drainInFlight()` 时不会等待自己退出而产生死锁（仅等待其他真实在途工具排空）。
- **双向对话与裁决桥接契约**（`parts/session-orchestrator/dialogue-router.ts` + `parts/blueprint-board/ticket-questions.ts`）：`wb_sync` 与 `POST /dialogue` 经 `DialogueRouter` 按 `@coordinator`/`@qa`/`@worker.<role>`/`@T-xxxx` 通过 `sessionController` 唤醒空闲目标并捕获回复（忙碌时转 `<sync-pulse>`，`urgent: true` 立即 `steer`），连续跨代理互醒内置 `<= 4` 轮熔断；`needDecision: true` 自动写入 `questions.json`，`resolve_question` 后自动推回原工单 Worker。
- **宿主回合遥测、零轮询流式/作业活性与单槽保代码重拉契约**（`loader/host-bridge.js` + `loader/index.js` + `core/session-activity.ts` + `parts/session-orchestrator/{turn-receipt,liveness-watch,slot-recycle}.ts`）：`host-bridge.js` 向内核注入 `getHostSessionTurnState` 并转发工具起止；`loader/index.js` 零轮询订阅 `agent/assistant-stream`（`chunk` 帧字节）与 `ctx.jobs.events`（`output`/`progress`）调用 `recordStream` / `recordJobOutput`，驱动 `SessionActivityTracker` 与 `liveness-watch.ts` 实时投影 `/state.sessionActivity` 并在长时间无进展时温和提示；Worker 结束未交卷时由 `turn-receipt.ts` 核对 4 项确定性事实后唤醒主控（零超时误杀）；`slot-recycle.ts`（`POST /sessions/recycle` + `wb_orchestrator(recycle)`）支持在保留 Worktree 未提交代码的前提下原地热替换 Worker/QA 会话。
- **DSH `0.3.0-rc.2` 原生右侧栏、输入框轻把手与桌面 CUA 事件契约**（`parts/virtual-cursors/{client-overlay.js,client/27-native-sidebar.js,client/28-input-dock.js}` + `loader/index.js` + `examples/parts/desktop-cua-guard.mjs`）：前端通过条件 `ctx.inject(["sidebarRight", "sidebarRightTabs"])` 注册官方右侧边栏标签页与 `sidebarRightTabs.guide` 导览页名片，仅在当前会话信号从无到有（上升沿）且宽屏未展开时调用 `sidebarRight.openTabIn` 温和展开；通过 `conversation.input.dock` 注册平时 0 像素隐身、有活浮出的单行提示把手；同时把「桌面自动操作三态胶囊」（`GET/POST /cua-guard`）与一次性新用户轻欢迎卡嵌入原生侧栏；`loader/index.js` 仅做无状态事件转发（`cua/operation-submit` → `cua.operation`，`session/event` 中 `source.kind === "cua-activity"` → `cua.activity`），所有让路策略收口在可拆卸单文件外挂 `desktop-cua-guard.mjs` 内，卸载后零残留。
- 外部 MCP、自描述接入与动态角色权限发现：`scripts/mcp-bridge.mjs` 通过 `/state` 动态读取 `state.tools`、`state.roles`（含自定义 `extends` 与 `.workbench/parts/*` 热插拔工具）与 `state.roleToolGrants`，同时 `parts/remote-commander/self-describe.ts` 提供 `GET /remote/skill.md` 与 Streamable HTTP `POST /remote/mcp` 零配置自描述入口；`parts/role-confinement/index.ts`（`matchingRegisteredTools` + `matchingRoleToolGrants`）与 `loader/host-bridge.js`（签名含 `getRoleToolGrants()`）对 `builtin: true` 核心角色及其未覆写 `tools.allow` 的派生角色动态放行匹配工具，并通过零硬编码 `RoleToolGrant` 插槽放行插件声明的工具/前缀模式（`tools.deny` 始终不可绕过）；`RoleProvider.skipQa` 支持数据驱动免 QA 快速结单。
- 需要重启时**不要手工强杀进程**：`parts/host-reloader` 会在全宿主多工作区双空闲且用户静默后拉起独立脚本静默自启（保留前台窗口与最小化状态、不抢焦点，且先关闭外层 Electron 根壳再终止子进程以防误弹崩溃框），新进程就绪后自动恢复零件开关、重绑工程与主控。诊断入口是 `doctor` 的 `shell-freshness` 检查。

## 三步自愈 SOP

**第 1 步 · 定位脱焊点。** 先跑体检，不要先读代码：

```bash
node scripts/wb.mjs doctor          # 人类可读：[PASS] / [WARN] / [FAIL] + 焊点编号
node scripts/wb.mjs doctor --json   # 机读：{ ok, checks: [{ id, seam, status, detail }] }
```

`--json` 有 FAIL 时退出码为 1，因此可以直接写进脚本门禁。若本机是旧版本、还没有 `doctor`，
就拿报错原文按上表「典型报错」列做关键字匹配，同样能定位到焊点编号。注意 **WARN 不是故障**：
最常见的是人类在「设置 → 外骨骼工作台」停用了某个零件，报告会直接点名是哪一个。

**第 2 步 · 只改那一条接缝。** 打开上表「我方文件」列指向的文件，按「宿主契约假设」列把形态
对齐即可。判据是「宿主给什么形状、我们就交出什么形状」，**不要顺手重构相邻逻辑**——把改动
面锁死在一条接缝上，下次升级才能靠同一张表再定位一次。

**第 3 步 · 双证验证。** 两件事都要成立才算修好：

```bash
npm run verify                      # 类型 + 零件零耦合 + 单测 + 打包
node scripts/wb.mjs doctor --json   # 期望 ok:true，且没有 FAIL
```

改过 `loader/*` 的，由 `host-reloader` 在双空闲后静默重启 DSH 再验证；只改 `parts/*`、`core/*` 或重新构建 `client/index.js` 的均走原地热替换，无需重启。若 doctor 报 `active-kernel` FAIL，说明既无预置内核也未构建，先跑 `npm run build`。

## 一次真实体检长什么样

在正常运行的机器上，输出应当形如（路径中的 `<state-dir>` 是本机 DSH 状态目录）：

```text
DSH 外骨骼工作台宿主焊点体检（doctor）

[PASS] endpoint-file · 焊点 4 — <state-dir>/workbench-v2/runtime-endpoint.json → http://127.0.0.1:<port>/api/workbench-v2
[PASS] http-config · 焊点 4 — GET /config → 200
[PASS] http-state · 焊点 4 — GET /state → 200
[PASS] http-parts · 焊点 4 — GET /parts → 200
[PASS] http-manual · 焊点 4 — GET /manual → 200
[PASS] session-controller · 焊点 2 — sessionControllerReady = true
[PASS] llm-adapter · 焊点 5 — llmReady = true
[PASS] parts-complete · 焊点 4 — 16 个零件全部就位
[PASS] shell-freshness · 焊点 4 — 静态外壳与磁盘一致（shellDirty=false）
[PASS] loader-sync-pulse · 焊点 1 — 已带 workbench-sync-pulse v4 source 标记（kind + form）
[PASS] loader-system-prompt · 焊点 6 — 已调用 systemPrompt.section 做会话级冻结注入
[PASS] role-confinement · 焊点 3 — 宿主 tools.restrict + tools.getAll 运行态就绪（已知工具 28，已封闭会话 1）
[PASS] client-overlay · 焊点 7 — client/index.js 存在
[PASS] active-kernel · 焊点 4 — dist/active.json 存在

结论：焊点全部就位（WARN 表示可用但降级，不影响运行）
对照文档：docs/HOST-SEAMS.md
```

## 五种最容易误判的情况

- **把 WARN 当故障**：`parts-complete` 的 WARN 只说明有人停用了零件，链路仍然可用；
- **把「没构建」当成「脱焊」**：`active-kernel` FAIL 通常只是没跑 `npm run build`；
- **改了外壳却没重启**：`loader/*` 的修改在重启前不会生效，容易误判为改错；
- **多开实例抢端口**：端点文件里的端口来自最后一次启动，真实端口以 doctor 打印的 `apiBase` 为准；
- **面板灰着但接口是好的**：`/state` 正常而界面空白，一般是前端静态资源旧了，重启 DSH 即可。

## 升级后的五分钟冒烟

DSH 换了版本、或你自己改完焊点后，按这四步走一遍，比读任何文档都快：

1. `node scripts/wb.mjs doctor` —— 14 条检查里只要没有 FAIL，接缝就是通的；
2. 打开右下角胶囊，逐个点开原型 / 蓝图 / 看板面板 —— 验证焊点 7 与焊点 4 的静态资源；
3. `curl -s <doctor 打印的 apiBase>/state` —— 验证 `/api/workbench-v2/*` 真的挂上了；
4. 派一张一步快单（`wb_ticket quick`）看它能否拉起执行代理 —— 验证焊点 2、3 的完整链路。

任何一步不通，回到「三步自愈 SOP」按 doctor 给出的焊点编号定位即可。

## 自愈改动怎么落盘（避免下次从零再排一遍）

排完一次故障，请把结论写回本表而不是留在聊天记录里：若是**契约形状**变了，直接改表里那
一行的「宿主契约假设」与「典型报错」两列；若是**新增了一条接缝**，才允许加第 8 行——加行之
前先问一句「这条真的不能挂到已有焊点下吗」。同时把这次的经验写成一条 `wb_vault(write)` 教训，
它会在新会话启动时被一次性冻结注入，下次同类报错能被直接想起。

这样做的收益是复利的：焊点表是**唯一**的接缝真值，排障经验沿它累积，而不是散落在无数个会话里。

## 为什么只维护这 7 个焊点

因为工作台对宿主只做三件事：**借它的会话、借它的模型、借它的界面**，外加把结果写回一条追加
式时间轴。凡是宿主原生已有的能力（时钟、上下文压缩、输出溢写、审批卡片、设置页容器），我们
一律直接复用、绝不自建第二套。焊点越少，升级时被砸碎的面就越小——这也是「向宿主做减法」这
条设计红线在工程上的具体形状。
