# DSH 外骨骼工作台（dsh-exoskeleton）

在线体验（不用安装，点开就能试）：[https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · 简体中文 · [English](README.en.md) · [1 分钟装好](#一1-分钟装好--怎么开始用) · [常见问题](#三常见问题)

DSH 外骨骼工作台是一套免费的开源本地 AI 协作底座，同时提供独立的桌面人机指挥面，以及 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 和 Antigravity（反重力）原生插件薄壳，让你电脑上的多款桌面 AI 软件共用同一份本地记忆、资料库、预览验收台和手机 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind)。**不会用可以直接在对话框里问 AI**，它会用日常话一步步教你，或者直接替你办好。

> 第一次用 GitHub 也能 1 分钟装好：把下面这句话直接复制发给你电脑里的 DeepSeek Harness（DSH）或桌面端 AI 助手，它会自动帮你装完并教会你用。

```text
帮我把 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 安装成电脑端 DeepSeek Harness (DSH) 插件，确认启用成功后，用大白话教我怎么打开右侧边栏开始用。
```

也可以在电脑端 DSH 左侧栏打开「插件 → 添加插件」，粘贴 `https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton` 点击安装。还没装 DSH？先去 [DeepSeek Harness 官方页面](https://github.com/deepseek-ai/deepseek-harness) 下载电脑版（支持 Windows / macOS / Linux；手机上的 DeepSeek App 无法安装插件）。

![DSH 外骨骼工作台界面预览](docs/assets/preview.png)

*界面预览：左边照常和 AI 对话，右边同屏展开计划、进度看板、记忆与资料库、预览验收台与实时协作状态。*

---

## 一、1 分钟装好 & 怎么开始用

装好之后，完全不需要背菜单、术语或命令，直接像平时聊天一样开口就行：

1. 按需挑好搭档模型：打开 DSH 的「设置 → 外骨骼工作台」，给负责出方案的总控、干活的执行助手和验收助手选好顺手的模型；想省费用可以打开「夜间半价排队」。也可以直接打开桌面独立人机指挥面，跟着首次上手的 3 步引导连好本机常用软件与手机。
2. 直接说你想做什么：
   - 记住长期偏好：「记住我的工作习惯：汇报先说结论和下一步，改文件前留好版本记录。」
   - 小改动一句话就行：「帮我把导出的表格处理好中文兼容问题，改完帮我测一遍再交给我。」
   - 大一点的活先看样再干：「帮我做一个带趋势图的数据整理页面，先把预览摆在右边让我看看，我满意后再拆开并行做好并逐项核对。」
3. 拿不准怎么点，直接问对话框里的 AI：插件自带面向普通人的日常使用指南，你在对话框里问「怎么翻看或删掉记住的事」「怎么挂自己的资料夹」「怎么连手机」「出门怎么远程用」，AI 会用大白话一步步教你，或者直接替你办好。

---

## 二、它能帮你省下哪些心力

1. 外置皮层本地记忆与毫秒级精确检索  
   平时交代过的个人偏好、写作规范、项目背景与经验笔记，都会以透明的纯文本保存在你自己的电脑目录里，电脑上接入的每一款 AI 软件共用同一份记忆，不用换个软件就从头再讲一遍。
   - **纯本地、零额外大模型**：内置三轨无向量精确检索，不额外下载向量模型权重、不挑显卡，本机毫秒级找到准确片段；平时只放轻巧目录不挤占聊天窗口，需要时才按行细读全文。
   - **审批可控、随时反悔**：长期核心记忆支持先提议、经你确认再正式写入；在记忆柜里可以随时用日常话搜索、点一下把旧条目「标过时」归档，或者撤销误改。

2. 清爽的桌面独立人机指挥面  
   除了内嵌在 DSH 和反重力里，工作台还自带独立的桌面人机指挥面，不依赖特定聊天软件也能直接使用：
   - **极简布局与 3 步上手引导**：默认只留干净的对话区与极窄侧栏，首次打开会自动发现本机常用的 AI 软件与同网手机，3 步就能连好，不用自己填配置。
   - **真实运行状态与耗时监控**：右侧画板按需展开，实时呈现链路耗时、动作心跳、运行状态与事件流水，一眼分清后台是真的在干活还是已经停住。
   - **随时翻看与无损撤销**：成品预览画板直接承接网页、图表与回传画面，支持满意定稿、提修改意见，并可随时翻看历史变动记录、一键无损撤销改动。

3. 与手机 ShellMind 4.0 记忆双向同步 + 免服务器远程回呼  
   支持与开源安卓应用 [ShellMind 4.0（随身外骨骼）](https://github.com/WeiQiLuo-HIAS/ShellMind) 双向配合，也可以免装软件直接用手机浏览器扫码打开：
   - **在家直连双向同步**：同一 Wi-Fi、手机热点或数据线下，电脑和手机互相发现后点一下「允许」或互输 6 位临时码就能配对。除了看进度、批确认、拍照直接传进电脑预览台，还能**双向同步记忆卡片**——电脑总结的习惯自动带到手机，手机随手记的暂存和灵感回家后自动并回电脑。
   - **出门 4G 免服务器回呼**：出门切流量后不想买云服务器或折腾内网穿透，可以照着 [零服务器远程回呼指南](shells/REMOTE_RELAY_KIT.md)，直接复用你常用 AI 软件的官方远程网页保持沟通；家里电脑里的 AI 还能按手机本地只读白名单回呼你口袋里的手机查询信息，涉及敏感操作一律本地拦下并交回给你本人处理。

4. 在 DSH 里平时 0 像素隐身，有成品自动在右侧展开  
   在新版 DSH 里，平时普通聊天时不占任何聊天画面；右侧边栏为空时导览页留有「外骨骼工作台」快捷名片，首次点开会给出包含三个常用按钮的轻欢迎卡（点完或收起就不再重复出现）。当对话产出成品预览或待确认事项时，右侧工作台会自动展开，输入框上方也会浮出单行提示条方便一键收放，不会遮挡对话文字；老版本 DSH 会自动切回右下角悬浮抽屉，无需手动调整。

5. 我的资料库与多类型预览验收台  
   - **我的资料库**：常用的项目说明卡、经验文档、写作规范或参考模板，都可以把本地文件夹一键挂进资料库，AI 平时只记目录，遇到相关任务再整篇细读。
   - **多类型预览验收台**：不只是网页，AI 生成的图片合集、文档逐页渲染图、长文稿件和数据表格都会直接摆进右侧预览台，支持翻页、放大看原图与版本并排对比；觉得没问题点「满意定稿」，哪处想调整点「提修改意见」写一句话回车即可。

6. 一套本机中枢，多款桌面 AI 软件共用  
   外骨骼核心作为本机独立中枢运行，不把你锁死在某一款 AI 软件里：
   - 在 **DSH** 里照常享受原生右侧栏、输入框轻提示条和权限守卫，同时自动连接本机中枢；
   - 在 **Antigravity（反重力）** 里装上随仓附带的官方薄壳插件，就能直接在右侧面板查看中枢状态、搜索外置皮层本地记忆与资料库、查看预览成品，并直连手机 ShellMind；
   - 如果你还用 Cursor、Claude Code 或其他桌面 AI 软件，可以把仓库里的 [自适配教具](shells/ADAPTER_KIT.md) 直接发给它，让它照着一步步接通同一套本机中枢、本地记忆和手机。

7. 省心干大活  
   - **分批边干边存**：遇到要处理很多文件或很多页面的大任务，自动按小批次逐批保存核对，中途断网、关闭软件或改天续跑都能接着干。
   - **盯紧进度不瞎猜**：实时观察后台助手是不是真的在输出推进，长时间没动静时温和提醒；点一下「重拉工位」完整保住已经改好的文件，原地换新助手接力。
   - **操作桌面懂让路**：需要 AI 操作电脑桌面软件时默认处于「礼貌让路」模式——你一动鼠标或键盘它就立刻暂停；离开座位时切到「离桌值守」即可放心连续执行。
   - **夜间省钱与无失忆接力**：开启夜间半价排队后，批量重活自动等到低谷时段执行，有急事随时点「急单」插队；长对话变慢时点一下「主控转生」，计划、进度与记忆自动带进干净新窗口。

---

## 三、常见问题

- 问：为什么在手机上点开 GitHub 只有文字和文件夹，看不到界面？  
  答：GitHub 是放代码和说明的地方，不是运行界面的页面。想立刻用手机或电脑浏览器体验界面，请点开顶部的 [在线体验页](https://weiqiluo-hias.github.io/dsh-exoskeleton/)。

- 问：本地记忆需要我额外下载大模型、买云盘或配置数据库吗？  
  答：不需要。外置皮层全部以纯文本保存在你自己的电脑文件夹里，检索在本地毫秒级完成，不需要下载额外的向量模型权重，也不用注册任何云账号；备份时可以直接镜像到你自己常用的同步盘或私有仓库。

- 问：手机上装的官方 DeepSeek App 或网页版聊天能安装这个插件吗？  
  答：不能。手机 App 和网页版聊天不支持安装插件，也无法读写电脑上的文件夹。这个插件需要装在电脑端的 DeepSeek Harness（DSH）或以独立桌面指挥面运行。

- 问：装在电脑上之后，在家和出门时分别怎么用手机配合？  
  答：在家同一 Wi-Fi 或手机热点下，用开源安卓应用 [ShellMind 4.0](https://github.com/WeiQiLuo-HIAS/ShellMind) 点一下「允许」或输入 6 位码配对，即可看进度、拍图传电脑并双向同步记忆卡片（也可免装软件直接用手机浏览器扫码）。出门切 4G 后，按 [零服务器远程回呼指南](shells/REMOTE_RELAY_KIT.md) 贴入你常用 AI 软件的官方远程网页链接，不用云服务器就能继续对话并在需要时回呼口袋手机查资料。

- 问：「复制一句话发给 AI」应该发给谁？  
  答：发给你电脑上已经装好的 DeepSeek Harness（DSH），或者能直接帮你操作电脑的桌面端 AI 助手（例如 Antigravity、Claude Code、Codex 等），不要发给手机里的聊天软件。

- 问：它和 Claude Code、Antigravity、Codex 是替代关系吗？  
  答：不是替代，而是互相配合。外骨骼作为本机公用中枢，帮你把记忆、资料库、预览台和手机伴侣统一起来：你可以继续在 DSH 里做主控与并行分工，在反重力里用官方插件薄壳直连同一套记忆和手机，或者把 [自适配教具](shells/ADAPTER_KIT.md) 发给其他桌面 AI 软件一起接进来。

---

## 四、开发者说明、架构与进阶资料

*以下折叠内容面向开发者、命令行用户与需要二次扩展的朋友，普通用户不用展开。*

<details>
<summary>1. 目录结构、命令行安装、构建测试与工程文档索引</summary>

```text
dsh-exoskeleton/                 # 包名 / DSH 插件 ID：dsh-exoskeleton
├── cortex/                      # 外置皮层本地纯文本记忆、三轨无向量检索（FTS5 + 目录树 + 图 PPR）与同步备份
├── daemon/                      # 单实例独立本机中枢、人机指挥面 v1、体征监控/撤销路由与皮层 REST 接口
├── shells/                      # 多宿主薄壳适配层与远程教具
│   ├── antigravity/             # Antigravity（反重力）官方原生插件薄壳（MCP App + 零依赖桥）
│   ├── dsh/                     # DSH L1 原生协同薄壳（非侵入探活与 6 项特权能力登记）
│   ├── ADAPTER_KIT.md           # 面向任意桌面 AI 软件的 L1/L2/L3 活体自适配教具
│   └── REMOTE_RELAY_KIT.md      # 零服务器远程通道与手机双向回呼信标教具
├── loader/                      # DSH 静态保护壳（工具代理、工作区内核池、宿主事件桥与热换芯）
├── core/                        # 极薄底板（5 组契约、时间轴、流式活性追踪与全链路测试）
├── parts/                       # 16 个零横向耦合独立零件（非测试源码均 <= 350 行）
├── examples/parts/              # 官方单文件热插拔外挂（mobile-companion.mjs、desktop-cua-guard.mjs）
├── client/index.js              # 预编译好的前端叠层与原生右侧栏包
├── dist/                        # 预编译内核版本、contracts 与 boot.py
├── docs/demo/                   # GitHub Pages 在线交互体验页与离线 React vendor 资产
├── docs/knowledge_base/         # 开源脱敏工程与设计哲学知识库
├── docs/assets/                 # 能力资产卡与界面预览图
└── scripts/                     # esbuild 打包、架构门禁、脱敏脚本与 doctor 体检工具
```

- 独立启动本机外骨骼中枢（单实例本地服务 + 桌面人机指挥面 v1）：
  ```bash
  npm run daemon
  ```
- Antigravity（反重力）薄壳插件隔离验证：
  ```bash
  node shells/antigravity/test/mcp-server.test.mjs
  ```
- DSH Web / CLI 安装（注意 `desktop` profile 由桌面端独占，请勿在终端运行 `dsh plugin --profile desktop`）：
  ```bash
  dsh plugin --profile web add github:WeiQiLuo-HIAS/dsh-exoskeleton
  # 或克隆本地后挂载：
  git clone https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton.git
  dsh plugin --profile web add <本仓库本地路径>
  ```
- 本地构建、回归与宿主焊点体检（需 Node.js >= 24）：
  ```bash
  npm install
  npm run verify                 # tsc --noEmit + check:parts + vitest run + esbuild 打包
  node scripts/wb.mjs doctor     # 宿主 7 大焊点 14 项检查（支持 --json）
  node scripts/curate-showcase.mjs --dry-run
  ```
- 进阶工程文档入口：
  - 多宿主活体自适配与零服务器远程教具：[`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md) · [`shells/REMOTE_RELAY_KIT.md`](shells/REMOTE_RELAY_KIT.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)
  - 工程与设计哲学知识库总览：[`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md)
  - 外骨骼与 DSH 能力资产卡：[`docs/assets/00_外骨骼与DSH能力资产卡.md`](docs/assets/00_外骨骼与DSH能力资产卡.md)
  - 2.0 演进设计与分期路线图：[`docs/roadmap-v2.md`](docs/roadmap-v2.md)
  - 宿主焊点与自愈 SOP：[`docs/HOST-SEAMS.md`](docs/HOST-SEAMS.md)
  - 架构蓝图与更新日志：[`docs/blueprint.md`](docs/blueprint.md) · [`CHANGELOG.md`](CHANGELOG.md)

</details>

<details>
<summary>2. 核心架构原则、外置皮层三轨检索与 16 个零耦合零件表</summary>

1. 外置皮层与三轨无向量检索：`cortex/` 将纯文本 Markdown（`canon/`、`domains/`、`playbooks/`、`archive/`）与追加事实流 `tape/` 存于 `~/.exoskeleton/`，结合 Node 24 内置 SQLite FTS5 词汇召回、层次目录树下钻与概念图 PPR 融合排序，支持行号范围精读、`canon/` 人类审批提案门控、显式 `mark_stale` 归档，以及本地同步目录/私有 Git 备份与还原。
2. 桌面独立人机指挥面 v1：`daemon/standalone-ui.mjs` + `cockpit-*.mjs` + `vitals-routes.mjs` 提供零外部 CDN、亮暗自适应的独立控制台，包含首次自动探测引导、`/api/exoskeleton/vitals` 真实延迟/心跳/Token 体征监控、同源预览验收、无损 `git revert` 撤销列表与按需加载的经典工程工作台视图。
3. 状态落盘优先与三层分离：计划、提问、四列工单、分批进度与事件日志全部以纯文本保存在 `.workbench/` 中；同源 `/preview` 支持网页、图片集、文档逐页图、Markdown 与表格展示及版本对比。
4. 决策、施工与验收职责隔离：通过 `tools.restrict` 与 `tools.deny` 限制越权工具（总控不直接改业务源码、黑盒验收不走源码捷径、后台执行不擅自弹窗打断人）。
5. 真实活性观测与分批韧性：通过宿主 `agent/assistant-stream` 与 `ctx.jobs.events` 做零轮询真实活性观测，不靠粗暴超时误杀慢任务；多对象工单支持分批存档与断点续跑。
6. 一切皆零件与双层热更新：静态外壳 `loader/index.js` 搭配无状态内核 `dist/releases/v*/kernel.mjs`（异常 200ms 自动回滚），`client/index.js` 支持 CSP 安全原地热更新，并兼容 DSH `0.3.0-rc.2` 原生右侧边栏与老宿主悬浮抽屉。

| 零件 ID | 职责摘要 | 零件 ID | 职责摘要 |
|---|---|---|---|
| `worktree-isolation` | 三种隔离驱动、槽位重挂载与安全合入 | `dropin-parts` | 监听 `.workbench/parts/` 热加载单文件零件 |
| `python-runtime` | 会话级常驻 Python、看图与大日志落盘 | `execution-guard` | 防误杀审批红线、QA 源码防火墙、写前语法检 |
| `knowledge-vault` | 纯文本知识库、SQLite FTS5 与三类本地资料挂载 | `overlay-drawer` | 停靠布局避让协调、钉住控制与 HTTP 桥接 |
| `temporal-pulse` | 有未读跨代理消息时尾部追加增量通知（静默 0 字节） | `virtual-cursors` | 原生右侧栏宿主、停靠抽屉、协作关系图与光标 |
| `role-confinement` | 可继承角色体系、物理工具封闭与动态授权 | `external-router` | 通用 ACP stdio JSON-RPC 2.0 外部路由 |
| `blueprint-board` | 三面蓝图、草稿本、多类型 `/preview` 与分批工单 | `client-bridge` | 跨端门铃 `SKILL.md`、技术手册与零黑话用户指南 |
| `blackbox-qa` | 独立黑盒验收出口 `wb_review` 与先验后合 | `host-reloader` | 0.1s 热换芯与 Windows 双空闲静默重启 |
| `session-orchestrator` | 会话绑定、并发槽位、活性监护、重拉与主控转生 | `remote-commander` | 远程网关、手机网页界面与 `wb_remote` |

完整零件元数据见 [`parts-manifest.json`](parts-manifest.json)。

</details>

<details>
<summary>3. 外部协议、热插拔外挂与 RoleToolGrant 扩展</summary>

- 外置皮层与指挥面 REST 接口（仅回环直连）：提供 `/api/exoskeleton/memory/{search,read,tree,propose,mark-stale,cards,sync}`、`/api/exoskeleton/tape/*`、`/api/exoskeleton/vitals`、`/api/exoskeleton/onboarding/detect` 与 `/api/exoskeleton/undo/{list,revert}`。
- 外部模型与客户端接入：API Key 及兼容网关模型直接使用 DSH 原生「设置 → 模型」；`external-router` 聚焦免 API Key 的本机订阅制 `acp --stdio` 客户端；也可用 `wb_bridge` 或 `node scripts/wb.mjs` 从外部客户端联动。
- 自描述远程接口与 MCP：提供 `GET /remote/state?sinceSeq=<n>`、`POST /remote/command`、`POST /remote/ui-ticket`（2 分钟一次性扫码门票换 `HttpOnly` Cookie 与 CSRF 校验）、`GET /remote/skill.md`、`POST /remote/mcp`（Streamable HTTP JSON-RPC 2.0）及 `GET /api/workbench-v2/remote/ui`。
- 单文件热插拔无线伴侣（[`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs)）：提供共享 `:8952` 网关（冲突自动顺延）、独立伴侣账本 `~/.dsh/workbench-v2/mobile-companion.json`（多实例防互抢）、双向 1 步弹窗确认配对与对称 6 位限时码、局域网/热点/mDNS/UDP 自适应发现与反向中继，以及 `wb_mobile` 工具与 `worker.errand` 角色。
- 单文件热插拔桌面礼貌让路外挂（[`examples/parts/desktop-cua-guard.mjs`](examples/parts/desktop-cua-guard.mjs)）：对接 DSH `cua/operation-submit` 与 `cua-activity` 事件，提供 `polite`（默认让路）/ `paused`（已暂停）/ `unattended`（离桌值守）三态切换、`wb_cua_guard` 工具与 `/cua-guard` 路由，停用或移除后零残留且不削弱 `execution-guard` 红线。
- 通用 `RoleToolGrant` 扩展：任意单文件 `.mjs`/`.ts`/`.py` 外挂放入 `.workbench/parts/` 或 `~/.dsh/workbench-v2/parts/`，声明 `roleToolGrants` 即可按工具名或前缀 `*` 接入角色体系与 `/preview`（`tools.deny` 红线不可绕过）。

</details>

---

## 致谢

- DeepSeek Harness (DSH)：插件宿主架构与原生能力支持。
- [2youg1/sprawling-agents](https://github.com/2youg1/sprawling-agents)：持久计算环境、追加式账本与纯文本记忆思路。
- [mashanglinyu/luanyujia-workbench](https://github.com/mashanglinyu/luanyujia-workbench)：「一切皆零件」可拆装工作台理念与外壳/热更新分离实践。
- Sakana AI · Continuous Thought Machines (CTM)：时间节拍与跨单元同步思路启发。

## License

MIT
