# 外骨骼（dsh-exoskeleton）

[下载 Windows 安装包（.exe，免环境自带离线教具）](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest) · [在线体验（不用安装，点开就能看效果）](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · 简体中文 · [English](README.en.md) · [给 AI 看的接入总导航](AGENTS.md)

**外骨骼**是一套装在你自己电脑上的免费开源本地协作软件，不绑死任何一家 AI 软件。你可以直接双击安装 Windows 桌面版（内置完整运行环境和离线教具，不用装 Node.js，不用翻墙也能直接打开看论文去 AI 味儿教程并本地测稿），也可以让电脑里现有的各种桌面或命令行 AI（Antigravity、DeepSeek Harness / DSH、Claude Code、Cursor、Gemini CLI 等）直接接进来，共用同一份本地记忆、随时连上手机一起干活，还能把反复折腾的事情做成一轮轮带自动备份和随时撤销的流程。

> **两条上手路，怎么顺手怎么来：**  
> - **纯新手最省事（推荐）**：去右侧「Releases」下载 `Exoskeleton-Setup-0.7.0.exe` 双击安装（或下绿色便携 `.zip` 解压即用，别点绿色的「Code -> Download ZIP」源码包）。装好打开后，软件会自动识别你电脑里已装的 AI 软件一键连上；一台桌面 AI 都没装也能直接填平台接入密码、点「先免费逛逛」，或直接点开**免联网内置教具**看完整的论文去 AI 味儿指南和本地测稿。关掉主窗口后会安静收在屏幕边上的小悬浮标签和右下角图标里，鼠标碰一下就能探出来干活。  
> - **已有桌面 AI 直接让它装**：把下面对应的一句话复制发给你电脑里正在用的桌面或命令行 AI（如 Antigravity、Cursor、Claude Code、Gemini CLI、DSH 等；纯网页版聊天框没法直接操作本地文件），剩下的交给它替你办好。

**1. 让 AI 帮你在电脑上装好并接通：**
```text
读一下 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 里的 AGENTS.md，帮我在本机装好外骨骼并接通我当前正在用的这个 AI 软件，跑完自检后用大白话告诉我怎么开始用。
```

**2. 把你经常反复折腾的事，做成带回滚和手机确认的自动流程（比如调音场、调参数）：**
```text
参考 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 里的 AGENTS.md 和 shells/WORKFLOW_KIT.md，帮我把我的「音场调节（或其他重复流程）」做成外骨骼循环流程：每轮自动备份配置，跑完推送到我手机让我试听拍板，调歪了能一键退回上一轮，满意了自动记下最终参数。
```

**3. 搭配手机端 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) 一起用：**
```text
帮我打开本机外骨骼的连接手机页面，生成一个配对链接，告诉我手机打开 ShellMind 粘贴后怎么连上电脑。
```

![外骨骼工作台界面预览](docs/assets/preview.png)

---

## 一、装在电脑上能帮你干什么

1. **双击装好就能用，干净零负担，由 AI 亲手带你上手**  
   既可以双击安装 Windows 桌面版（自带贴边悬浮小标签、右下角半透明确认小弹窗、自动发现本机已装 AI 一键接通与开机安静守候），也可以直接在 Antigravity / DSH 等软件侧栏打开同款界面。首次打开干干净净不堆杂乱按钮：连上 AI 后，AI 会先问清你最想分担哪种事，当场替你办成第一件小事并在旁边亲手亮出第一张真卡片；平时没事安静待命，有进度、待确认事项或改动时才自动浮现。安装包里还直接附带了**免联网离线教具**（完整 5 篇论文与答辩去 AI 味儿教程 + 本地秒测 AI 套话工具 + 音场循环调校模板），没梯子、断网也能直接看和用。

2. **换不同的 AI 软件，记忆一直在自己手里**  
   平时交代过的个人习惯、写作口味、房间声学数据、项目背景，全部存成透明可读的纯文本文件放在你自己电脑里。今天用 Gemini、明天用 DeepSeek 或 Claude，它们看到的都是同一份记忆，不用每次换软件都从头再讲一遍。不用额外下载大模型、不挑显卡，搜以前的记录瞬间出结果；不想要哪条记忆，打开页面点一下「标过时」就行。换新电脑时，点一下就能通过你自己的网盘同步文件夹（如 OneDrive、坚果云）或私人代码库把全部记忆带走。

3. **把需要反复折腾的活，做成一轮轮带备份的流程**  
   像房间音场调节、反复改方案、批量调参数这类需要“试一下 → 看结果 → 再微调”的活，直接让 AI 帮你做成循环流程：每轮改动前自动备份当前文件，跑完把前后对比推到电脑或手机上问你满不满意。这一轮调歪了，点一下就能精确退回前面最好听或最好用的那一版；满意结束时，只把最终确认的好结果记进长期记忆，中间几十轮试错废料不会把对话越聊越乱。

   > **看看这个原本为工程开发打造的外骨骼能自由定制成什么样**：仓库里自带了两份跨界衍生教具示例：[房间音场调校流程模板](shells/examples/workflows/acoustic-tuning-loop.json) 和 [科研论文与答辩讲稿去 AI 味教具](shells/ACADEMIC_WRITING_KIT.md)（不绑定具体课题，自带文字检查脚本和个人参考论文目录，装好外骨骼后跟 AI 说一声就能直接用，也可以单独拷走）。它们不是外骨骼的固定用途，而是用来示范：只要给通用底座挂上你自己的经验文档和小脚本，每个人都能把它定制成贴合自己专业和工作习惯的顺手工具。

4. **对话聊很久也不变慢，随时能叫停、随时能反悔**  
   长对话跑久了，大段日志和测量数据会自动存到后台不挤占聊天窗口，需要翻很久以前的记录时再按需查原文。想让 AI 客观挑刺、不受之前思路影响时，打开「屏蔽旧思路」就能让它重新审视。界面顶部常驻「一键全停」开关，觉得 AI 跑偏随时 1 秒刹住；改完代码或文件不满意，点一下「撤销修改」就能无损恢复，不用懂 Git 命令。

5. **电脑和手机打通，出门在外也能顺手管电脑**  
   配套开源安卓应用 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) 全程采用手机竖屏原生界面直接连接你电脑上的外骨骼：
   - **在家或开手机热点**：插数据线、连同一 Wi-Fi 或手机开个人热点给电脑连，打开即自动发现并连上，免去繁琐配置；
   - **出门用流量（4G/5G）**：电脑复制一条配对链接粘贴进手机，即自动配齐局域网与端到端加密远程地址，不经第三方保存你的对话；如果你正在用支持手机远程访问的桌面 AI 软件（或使用 iPhone/iPad），也可以直接在手机浏览器打开它的远程页面并点开「外骨骼」面板（已适配手机大字号排版），一键管电脑上其他在线 AI，安卓手机还可一键唤起原生 ShellMind。

6. **电脑上已有的好软件和工具，直接拿来一起用**  
   你电脑上已经装好的软件、测频脚本、数据处理命令，或者某款 AI 软件自带的浏览器插件，直接让 AI 照着模板连上外骨骼，电脑上的所有 AI 软件和手机都能立刻共用，不用重复折腾。

7. **大活自动分着干、不互踩、干完一起验收**  
   遇到要改很多文件或做网页、图表、文档的大活，外骨骼可以把每份改动隔离在独立副本里分别验证、确认没冲突再合并回正式文件，成品直接摆进预览区翻页对比验收，满意定稿、不满意写一句话接着改。

---

## 二、常见问题

- **问：我没装 DeepSeek Harness（DSH），平时只用 Gemini / Antigravity / Cursor / Claude，能用吗？**  
  答：完全可以。外骨骼本身就是独立装在你自己电脑上的本地服务，任何支持装扩展插件、连接本机工具（MCP）或运行命令的桌面/命令行 AI 软件都能直接接进来共用。把开头的第 1 句口令发给你正在用的桌面 AI 就行（注意浏览器里的纯网页版 AI 无法直接替你装本地软件）。

- **问：我的聊天记录、记忆和调音参数会传到别人的服务器吗？**  
  答：不会。所有记忆文件和流程记录都保存在你自己电脑的文件夹里；手机远程连家里电脑时采用端到端加密传输，换机同步也只连你自己指定的网盘文件夹或私人代码库。

- **问：为什么在手机上打开 GitHub 只有文字和文件夹？**  
  答：GitHub 是存放说明和源码的地方。想在浏览器直接看界面效果，点顶部的 [在线体验页](https://weiqiluo-hias.github.io/dsh-exoskeleton/)；安卓手机/华为平板请去 [ShellMind 下载页](https://github.com/WeiQiLuo-HIAS/ShellMind/releases/latest) 下载并安装安卓安装包（`.apk`，别下页面上的源码包）；iPhone/iPad 用户可直接在桌面 AI 的手机远程页点开「外骨骼」自适应面板使用。

- **问：我想把这套工具和去 AI 味儿教程分享给不懂技术或暂时打不开 GitHub 的朋友，怎么发最省事？**  
  答：直接把 `Releases` 里的 `Exoskeleton-Setup-0.7.0.exe` 安装包（或绿色便携 `.zip`）发给他就行。安装包里已经自带运行环境和全套离线教具（含论文去 AI 味儿 5 篇教程、本地测稿工具和音场调节模板），双击装好断网也能直接打开看教程和测文稿，不用折腾梯子和命令行。

---

## 三、给 AI 助手与开发者的技术文档索引

*普通用户看到这里就够了。以下折叠区与 `AGENTS.md` 专为 AI 助手和开发者准备，包含精准的目录、接口、命令与扩展规范。*

- **AI 助手总入口**：[`AGENTS.md`](AGENTS.md)
- **定制循环工作流指南与跨界衍生教具示例**：[`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md) · [`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json) · [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md) · [`shells/examples/academic-writing-kit/`](shells/examples/academic-writing-kit/README.md)
- **接入任意新 AI 软件指南**：[`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)
- **复用生态插件与本机命令行薄桥指南**：[`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md) · [`shells/examples/borrow-bridge-template.mjs`](shells/examples/borrow-bridge-template.mjs)
- **一页式源码架构定位地图**：[`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md)

<details>
<summary>目录结构、命令行启动、构建测试与工程文档展开</summary>

```text
dsh-exoskeleton/
├── AGENTS.md                    # 给外部 AI 助手的一页式总导航
├── apps/desktop/                # Windows 桌面本体安装包壳（无边框主窗、贴边浮窗、角落确认窗、系统托盘与内置运行环境）
├── bin/exo.mjs                  # L3 轻量命令行入口（exo status / memory / bus / pair）
├── cortex/                      # 本地纯文本记忆、FTS5+目录树+PPR 搜索、多级上下文压缩、离线整理与盲审历史核查
├── daemon/                      # 操作系统命名管道单实例核心、统一主窗/探头浮窗/角落确认窗、AI 自动发现、离线教具与 HTTP MCP
├── organs/                      # 可热插拔扩展器官（war-room / adaptive-swarm / workflow-loop）
├── shells/                      # 各宿主薄壳样板、工具薄桥模板与面向 AI 的实操指南
│   ├── antigravity/             # Antigravity 原生薄壳插件（白名单通用透传 + 4 原语 MCP）
│   ├── dsh/                     # DSH L1 协同薄壳
│   ├── examples/                # borrow-bridge-template.mjs、workflows/ 示范模板与 academic-writing-kit/ 科研写作教具包
│   ├── ACADEMIC_WRITING_KIT.md  # 科研与长文去 AI 味写作审校教具指南
│   ├── ADAPTER_KIT.md           # 新宿主接入协议指南
│   ├── ECOSYSTEM_REUSE_KIT.md   # 生态插件复用、跨宿主借力与一体化指南
│   └── WORKFLOW_KIT.md          # 定制循环工作流指南
├── core/ & parts/ & loader/     # 内核底板、零耦合零件与 DSH 兼容外壳
├── scripts/mcp-bridge.mjs       # 标准 L2 stdio MCP 透传桥（直连核心 POST /api/exoskeleton/mcp）
└── docs/                        # ARCHITECTURE_MAP.md、在线演示页与知识库
```

- 独立启动本机外骨骼服务（Node.js >= 24）：
  ```bash
  npm install
  npm run daemon
  ```
- 命令行速查与验证：
  ```bash
  node bin/exo.mjs status
  npm run typecheck
  npm run check:parts
  npx vitest run --maxWorkers=2 --testTimeout=20000
  npm run build
  ```
- 更多资料：[`CHANGELOG.md`](CHANGELOG.md) · [`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)

</details>

---

## 致谢与开源协议

感谢 DeepSeek Harness (DSH)、`sprawling-agents`、`luanyujia-workbench` 与 CTM 等开源社区思路启发。本项目采用 [MIT License](LICENSE) 开源。
