# DSH 外骨骼工作台（dsh-exoskeleton）

在线体验（不用安装，点开就能试）：[https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · 简体中文 · [English](README.en.md) · [1 分钟装好](#一1-分钟装好--怎么开始用) · [常见问题](#三常见问题)

DSH 外骨骼工作台是一套免费的开源本地 AI 协作底座，同时作为 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的原生插件与本机公用外骨骼中枢运行。在 DSH 里，平时普通聊天时 0 像素隐身不挡画面，一旦产出成品预览或需要确认的事项就会自动在右侧边栏展开，把计划、资料库、预览验收台和手机遥控摆在你手边；现在还支持通过官方反重力（Antigravity）插件薄壳与自适配指南，让电脑上装的其他桌面 AI 软件也能免绕道直连同一套本地资料库、预览台与手机 ShellMind。

> 第一次用 GitHub 也能 1 分钟装好：把下面这句话直接复制发给你电脑里的 DeepSeek Harness（DSH）或桌面端 AI 助手，它会自动帮你装完并教会你用。

```text
帮我把 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 安装成电脑端 DeepSeek Harness (DSH) 插件，确认启用成功后，用大白话教我怎么打开右侧边栏开始用。
```

也可以在电脑端 DSH 左侧栏打开「插件 → 添加插件」，粘贴 `https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton` 点击安装。还没装 DSH？先去 [DeepSeek Harness 官方页面](https://github.com/deepseek-ai/deepseek-harness) 下载电脑版（支持 Windows / macOS / Linux；手机上的 DeepSeek App 无法安装插件）。

![DSH 外骨骼工作台界面预览](docs/assets/preview.png)

*界面预览：左边照常和 AI 对话，右边同屏展开计划、进度看板、资料库、预览验收台与实时协作状态。*

---

## 一、1 分钟装好 & 怎么开始用

装好之后，完全不需要背菜单或命令，直接像平时聊天一样开口就行：

1. 先按需挑好搭档模型：打开 DSH 的「设置 → 外骨骼工作台」，给负责出方案的总控、干活的执行助手、以及验收助手选好顺手的模型；想省费用可以打开「夜间半价排队」。
2. 直接说你想做什么：
   - 小改动一句话就行：「帮我把导出的表格处理好中文兼容问题，改完帮我测一遍再交给我。」
   - 大一点的活先看样再干：「帮我做一个带趋势图的数据整理页面，先把预览摆在右边让我看看，我满意后再拆开并行做好并逐项核对。」
3. 拿不准怎么点，直接问对话框里的 AI：插件自带面向普通人的无黑话使用指南，你在对话框里问「怎么挂自己的资料夹」「怎么连手机」「怎么暂停桌面操作」，AI 会用日常话一步步教你，或者直接替你办好。

---

## 二、它能帮你省下哪些心力

1. 平时 0 像素隐身，有成品自动在右侧展开  
   在新版 DSH 里，平时普通聊天时不占任何聊天画面；右侧边栏为空时导览页留有「外骨骼工作台」快捷名片，首次点开还会给出包含三个常用按钮的轻欢迎卡（点完或收起就不再重复出现）。当对话首次产出成品预览或待确认事项时，右侧工作台会自动展开，输入框上方也会浮出单行提示条方便一键收放，不会遮挡对话文字；如果你用的是老版本 DSH，它会自动切回右下角悬浮抽屉，无需手动调整。

2. 我的资料库  
   平时常用的项目说明卡、经验文档、写作规范或参考模板，都可以把本地文件夹一键挂进「我的资料库」。AI 平时只记一份很轻的目录清单，不占聊天记忆；真正遇到相关任务时，它会自己翻开整篇资料细读，省得你每次重复交代背景。

3. 多类型预览验收台  
   不只是网页，AI 生成的图片合集、文档逐页渲染图、长文稿件和数据表格，都会直接摆进右侧预览台。支持翻页浏览、点击放大看原图、以及两个版本并排对比；觉得没问题点一下「满意定稿」，哪一页或哪一处想调整，点「提修改意见」写一句话回车，马上转告对话框里的 AI 去改。

4. 电脑与手机双向配合  
   支持与开源安卓应用 [ShellMind（随身外骨骼）](https://github.com/WeiQiLuo-HIAS/ShellMind) 双向联动，也可以免装软件直接用手机浏览器扫码打开：
   - 同一 Wi-Fi 或手机热点下，电脑和手机互相发现后点一下「允许」就能完成配对，也提供两边互输的 6 位临时配对码备用，换网络后自动重连。
   - 出门在外可以随时查看电脑进度、批复确认弹窗、发加急任务，或者用手机拍一张手写笔记、白板或现场照片直接传回电脑预览台，让电脑里的 AI 接着整理。

5. 一套本地中枢，多款桌面 AI 软件共用  
   从 `v0.5.0` 开始，外骨骼把核心能力抽离为本机单实例运行的独立中枢，不再只绑死在一款软件里：
   - 在 **DSH** 里照常享受原生右侧栏、输入框轻提示条和权限守卫，同时自动与本机中枢协同；
   - 在 **Antigravity（反重力）** 里装上随仓附带的官方薄壳插件，就能直接在右侧面板查看中枢状态、搜索本地资料库、查看预览成品，并直接调用手机 ShellMind，不用绕道打开 DSH；
   - 如果你还用 Cursor、Claude Code 或其他桌面 AI 软件，可以把仓库里的 [自适配教具](shells/ADAPTER_KIT.md) 直接发给它，让它照着一步步接通同一套本机中枢和手机。

6. 省心干大活  
   - 分批边干边存：遇到要处理很多文件、很多页面或很多条目的大任务，会自动按小批次逐批落盘保存并核对，中途断网、关闭软件或改天续跑，都能从下一批接着干，不白费功夫。
   - 盯紧进度不瞎猜：实时观察后台助手是不是真的在输出和干活，长时间没动静时会温和提醒；点一下「重拉工位」会完整保住已经改好的文件，原地换一个新助手接力。
   - 操作桌面懂让路：需要 AI 帮忙操作电脑桌面软件时，默认处在「礼貌让路」模式——只要你动了鼠标或键盘，AI 就会立刻暂停把电脑还给你；准备离开座位时，点一下顶部的状态按钮切到「离桌值守」，它就会安心连续干活。
   - 夜间省钱与无失忆接力：打开夜间半价排队后，批量重活自动等到低谷时段执行，白天有急事随时点「急单」插队；对话聊太长变慢时，点一下「主控转生」即可换上干净的新窗口，计划、进度和笔记自动接过来。

7. 不懂不用背教程  
   没有需要死记硬背的术语、快捷键或配置文件。任何功能随时可单独开关，关掉就安静不打扰；碰到任何不清楚的地方，直接在对话框里问 AI 就行。

---

## 三、常见问题

- 问：为什么在手机上点开 GitHub 只有文字和文件夹，看不到界面？  
  答：GitHub 是放代码和说明的地方，不是运行界面的页面。想立刻用手机或电脑浏览器体验界面，请点开顶部的 [在线体验页](https://weiqiluo-hias.github.io/dsh-exoskeleton/)。

- 问：手机上装的官方 DeepSeek App 或网页版聊天能安装这个插件吗？  
  答：不能。手机 App 和网页版聊天不支持安装插件，也无法读写电脑上的文件夹。这个插件必须装在电脑端的 DeepSeek Harness（DSH）里。

- 问：装在电脑上之后，我出门时怎么用手机配合？  
  答：打开电脑端工作台的「手机遥控」，用手机浏览器扫二维码，或者安装开源安卓应用 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) 与电脑配对。之后就可以在手机上看进度、拍图传电脑、发急单或点审批。

- 问：「复制一句话发给 AI」应该发给谁？  
  答：发给你电脑上已经装好的 DeepSeek Harness（DSH），或者能直接帮你操作电脑的桌面端 AI 助手（例如 Claude Code、Antigravity、Codex 等），不要发给手机里的聊天软件。

- 问：它和 Claude Code、Antigravity、Codex 是替代关系吗？  
  答：不是替代，而是互相配合。外骨骼现在是独立运行的本机公用中枢：你可以继续在 DSH 里用它做主控与并行分工，也可以直接装上 Antigravity 官方插件薄壳在反重力里直连同一套资料库、预览台和手机 ShellMind，或者把 [自适配教具](shells/ADAPTER_KIT.md) 发给其他桌面 AI 软件一起接进来。

---

## 四、开发者说明、架构与进阶资料

*以下折叠内容面向开发者、命令行用户与需要二次扩展的朋友，普通用户不用展开。*

<details>
<summary>1. 目录结构、命令行安装、构建测试与工程文档索引</summary>

```text
dsh-exoskeleton/                 # 包名 / DSH 插件 ID：dsh-exoskeleton
├── daemon/                      # 独立单实例本机外骨骼中枢、原子锁拉起与离线浏览器控制台
├── shells/                      # 多宿主薄壳适配层
│   ├── antigravity/             # Antigravity（反重力）官方原生插件薄壳（MCP App + 零依赖桥）
│   ├── dsh/                     # DSH L1 原生协同薄壳（非侵入探活与 6 项特权能力登记）
│   └── ADAPTER_KIT.md           # 面向任意桌面 AI 软件的 L1/L2/L3 活体自适配教具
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

- 独立启动本机外骨骼中枢（单实例本地服务 + 离线浏览器台面）：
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
  - 多宿主活体自适配教具：[`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)
  - 工程与设计哲学知识库总览：[`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md)
  - 外骨骼与 DSH 能力资产卡：[`docs/assets/00_外骨骼与DSH能力资产卡.md`](docs/assets/00_外骨骼与DSH能力资产卡.md)
  - 2.0 演进设计与分期路线图：[`docs/roadmap-v2.md`](docs/roadmap-v2.md)
  - 宿主焊点与自愈 SOP：[`docs/HOST-SEAMS.md`](docs/HOST-SEAMS.md)
  - 架构蓝图与更新日志：[`docs/blueprint.md`](docs/blueprint.md) · [`CHANGELOG.md`](CHANGELOG.md)

</details>

<details>
<summary>2. 核心架构原则、双层热更新与 16 个零耦合零件表</summary>

1. 状态落盘优先：计划、提问、四列工单、分批进度与事件日志全部以纯文本保存在 `.workbench/` 中，支持 `reuseFrom` 复用槽位、`skipQa` 直结与主控无失忆转生。
2. 预览、计划与看板三层分离：同源 `/preview` 支持网页、图片集、文档逐页图、Markdown 与表格展示以及版本对比；计划三轴锁定后机械装配派单，减少转述失真。
3. 决策、施工与验收职责隔离：通过 `tools.restrict` 与 `tools.deny` 限制越权工具（总控不直接改业务源码、黑盒验收不走源码捷径、后台执行不擅自弹窗打断人）。
4. 真实活性观测与分批韧性：通过宿主 `agent/assistant-stream` 与 `ctx.jobs.events` 做零轮询真实活性观测，不靠粗暴超时误杀慢任务；多对象工单支持分批存档与断点续跑。
5. 三轨本地资料库与前缀缓存保护：`knowledge-vault` 同时支持长期/短期记忆与本地文件夹挂载（能力资产卡、思维知识库、原典样板库），首轮只注入极薄目录名片，命中后按需整篇细读。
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
