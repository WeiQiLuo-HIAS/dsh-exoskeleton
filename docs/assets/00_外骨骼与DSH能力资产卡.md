# 外骨骼与 DSH 能力资产卡（动工前速查）

> **用途**：在修改架构、设计新功能或排障前整篇通读本卡。先盘点 **DeepSeek Harness（DSH）宿主原生能力**与 **DSH 外骨骼工作台（`dsh-exoskeleton`）16 个核心零件**，能直接复用的绝不重复造轮子。
> **适用版本**：DSH `0.3.0-rc.2` + `dsh-exoskeleton` v2（开源通用脱敏版，不含本机隐私路径）。

---

## 一、DSH 宿主（`0.3.0-rc.2`）核心层级与原生可复用能力

工作台通过 7 条最小焊点与宿主共生（细则见 `docs/HOST-SEAMS.md`）。以下 6 层能力由宿主原生提供，外骨骼只做薄适配或主动退让：

| 层级 | 宿主核心接口 / 机制 | 原生可直接复用的能力 | 外骨骼边界与避坑要点 |
|---|---|---|---|
| **1. Cordis 插件内核层** | `ctx.inject([...])`、`ctx.get(name)`、`ctx[Symbol.for("cordis.root")]`、`ctx.on("dispose")` | 依赖注入、插件生命周期管理、服务共享与事件总线 | 严禁访问未 `inject` 的 `ctx.root` 属性；统一通过 `Symbol.for("cordis.root")` 与 `ctx.get` 取服务 |
| **2. 会话与子代理层** | `sessionController`、`modelController.catalog()`、`workspaceRegistry`、`systemPrompt.section`、`tools/pre-execute` & `tools/post-execute` | 会话创建/续跑/中断、多模型目录与推理档位管理、上下文压缩、输出溢写、原生审批卡片 | `wait`/`events`/`state` 必传有效 `AbortSignal`；`post-execute` 合成消息须带非 `"plugin"` 的 `source.kind`；系统提示词走 `systemPrompt.section` 会话级冻结注入 |
| **3. `ctx.skills` 技能层** | 宿主原生 `skills/` 发现与按需激活 | 标准 Skill 目录发现、元信息摘要与按需加载 | 外骨骼知识库不重造第二套 Skill 引擎；外部客户端门铃也复用各自官方 `skills/` 目录 |
| **4. `ctx.jobs` 作业层** | 宿主原生后台长任务管理（`job_output` / `job_list` / `job_kill`） | 异步命令执行、长日志流式观测与进程生命周期管理 | 后台读日志类工具不抢占前端虚拟光标；禁止绕过审批护栏暴力杀进程 |
| **5. `dsh-cua` 桌面操控层** | 宿主原生桌面视觉点击与键鼠自动化工具 | 需要操控真实桌面软件或 GUI 验收时直接调用 | 受 `role-confinement` 物理隔离保护，防止后台执行代理在未授权时误抢用户桌面焦点 |
| **6. `sidebarRight` 与前端宿主层** | `shell.overlay`、`settings.section`、`sidebarRight`、`[data-rightbar-col]`、`[data-composer-input]`、`uiWorkspace.listDirectory` | 原生明暗主题 CSS 变量、右侧边栏布局、内置设置页容器、官方 Miller 分栏目录浏览器 | 检测到原生 `uiWorkspace.listDirectory` 时自动退让；前端浮层必须为经典 ES5 脚本且遵守零空转纪律 |

---

## 二、DSH 外骨骼工作台（`dsh-exoskeleton`）16 个核心零件速查表

所有零件遵循零跨零件耦合（只依赖 `core/` 或本目录）与单文件 `<= 350` 行门禁，且可在原生「设置 → 外骨骼工作台」逐一热开关：

| # | 零件 ID | 中文名 | 核心职责 | 暴露工具 / 路由 / 面板 |
|---|---|---|---|---|
| 1 | `worktree-isolation` | 执行隔离工作区 | `git-worktree` / `shadow-dir` / `none` 三种隔离与安全合入 | `isolation:*`、`lifecycle:worktree-merge` |
| 2 | `python-runtime` | 常驻 Python 运行时 | 按会话与目录隔离的常驻 Python 3（保留变量、贴图、超长输出落盘） | `wb_python` |
| 3 | `knowledge-vault` | 知识与资产库 | **三轨本地目录挂载**（能力资产卡 / 思维知识库 / 原典样板库）+ 开机极薄名片 + 整篇通读 + 双账本纯文本记忆与 SQLite FTS5 全文检索 | `wb_vault`、面板 `knowledge-vault`、`GET /vault`、`POST /vault/mount`、`POST /vault/toggle`、`GET /vault/doc` |
| 4 | `temporal-pulse` | 跨代理同步脉冲 | 仅在有未读协同消息时注入的跨角色传话筒（平时零打扰） | `wb_sync` |
| 5 | `role-confinement` | 角色边界与工具封闭 | 可继承角色树与物理工具收口（防止子代理越权或弹窗打扰） | `wb_role` |
| 6 | `blueprint-board` | 蓝图与工单看板 | 活蓝图总纲/章节、同源 `/preview` 原型沙盘、工单四列看板与实时插话 | `wb_plan`、`wb_ticket`、`wb_submit`、`GET /preview`、`GET /ticket` |
| 7 | `blackbox-qa` | 黑盒 QA 验收 | 不看源码、以真实用户视角黑盒实测并对照蓝图验收，通过后合入 | `wb_review` |
| 8 | `session-orchestrator` | 会话编排 | 懒绑定主控、按槽位并行拉起与热复用执行代理、单槽保代码热替换、峰谷限流 | `wb_orchestrator`、`/jump-coordinator`、`/offpeak`、`/dialogue`、`/sessions/recycle` |
| 9 | `dropin-parts` | 单文件热收录零件槽 | 扫描 `.workbench/parts/`（及全局槽位），零编译热挂 `.mjs`/`.ts` 或 `# @wb-part` `.py` 新能力 | `parts:dropin-js`、`parts:dropin-python` |
| 10 | `execution-guard` | 轻量机械防线 | 防误杀进程审批、QA 源码物理隔离、写前真语法检查 | `guard:*` |
| 11 | `overlay-drawer` | 语义浮层抽屉与桥接 | 桌面悬浮面板状态机、HTTP+SSE 回环安全桥与动态路由分发 | `wb_surface`、`/state`、`/events`、`/config`、`/tool`、`/fs-dirs` |
| 12 | `virtual-cursors` | 虚拟光标与前端叠层 | 右下角胶囊、右侧停靠坞、多角色实时光标、舰队视图与各核心面板 UI | `client/index.js`（由 `parts/virtual-cursors/client/*.js` 打包） |
| 13 | `external-router` | 外部 ACP 路由插槽 | 免 API Key 接入本机开放协议 ACP CLI 工具（支持多模态与审批透传） | `llm:external-acp`、`runtime:external.cli` |
| 14 | `client-bridge` | 跨端大脑触手 | 探测外部 AI 客户端官方 `skills/` 目录，安全收发 15 行门铃并生成活说明书 | `wb_bridge`、面板 `client-bridge`、`GET /manual` |
| 15 | `host-reloader` | 双空闲静默自重启 | 热更内核原地换新 + 外壳变更双空闲静默自启与断点续连 | `wb_reload`、`/reload*` |
| 16 | `remote-commander` | 手机遥控与远程通知 | ShellMind 随身伴侣、手机网页控制台、微信/飞书推送与 Streamable HTTP MCP | `wb_remote`、面板 `remote-commander`、`/remote/*` |

### 热插拔单文件外挂槽（`parts/*.mjs` / `*.py`）
- **位置**：项目工作区 `.workbench/parts/`（或全局外骨骼家目录 `parts/`）；
- **能力**：放进 1 个导出 `PartDefinition` 的 `.mjs`/`.ts` 或带 `# @wb-part` 元信息头的 `.py` 文件，无需重启、无需改内核、无需重新打包，即刻注册为新工具、新 HTTP 路由或新面板；
- **样板生成**：在设置面板点「生成样板」或调用 `POST /config { seedDropin: true }`。

---

## 三、动工前查卡原则（红线）

1. **先查宿主，再查零件，最后才新建**：
   - 宿主 `0.3.0-rc.2` 已有原生能力（如技能加载 `ctx.skills`、作业管理 `ctx.jobs`、模型配置 `llm-pi-ai`、Miller 目录选择器）→ **直接复用或退让，绝不重造第二套**；
   - 现有 16 个核心零件已有对应职责与扩展点（例如新知识源挂进 `knowledge-vault`、新工具路由挂进 `chassis.registerRoute`）→ **在对应零件内按单文件 `<= 350` 行拆模块演进**；
   - 仅属于某个具体项目的定制工具/面板/工作流 → **优先扔进 `.workbench/parts/` 单文件热插拔槽**，保持内核通用精干。
2. **命中即整篇通读，不靠碎片段拍脑袋**：
   - 启动记忆里只带极薄目录名片；一旦任务命中本卡或某本知识库，立即用 `wb_vault(action="read", mountId="...")` 整篇通读总览与关键章节，再用 `wb_vault(action="search")` 在大语料里精准定位。
3. **沉淀闭环**：
   - 每次重大架构拆解或实证排坑结束后，顺手用 `wb_vault(action="save_doc")` 把可复用的能力卡片或带现场证据的知识模块落盘为 `.md`，让下一轮直接站在肩膀上。
