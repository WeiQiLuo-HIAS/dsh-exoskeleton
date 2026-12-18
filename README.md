# 外骨骼（dsh-exoskeleton）

在线体验（不用安装，点开就能看效果）：[https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · 简体中文 · [English](README.en.md) · [给 AI 看的接入总导航](AGENTS.md)

**外骨骼**是一套装在你自己电脑上的免费开源本地协作服务，不绑死任何一家 AI 软件。它让你电脑上正在用的各种桌面或命令行 AI（Gemini CLI、Antigravity、DeepSeek Harness / DSH、Claude Code、Cursor 等）共用同一份本地记忆、随时连上手机一起干活，还能把反复折腾的事情（比如调音场、改长稿、调实验参数）做成一轮轮带自动备份和随时撤销的流程。

> 哪怕完全不懂代码，1 分钟也能开始用——直接把下面对应的一句话复制发给你电脑里正在用的 AI，剩下的交给它替你办好。  
> **提示**：浏览器里的网页版聊天框没法直接替你装软件或改本地文件，请把下面口令发给装在电脑上、能操作本地文件的桌面或命令行 AI（如 Antigravity、Cursor、Claude Code、Gemini CLI、DSH 等）。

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

**4. 给论文、开题/中期报告或答辩讲稿「去 AI 味」（不绑定课题、不串味，自带检查脚本和每轮备份）：**
```text
读一下 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 里的 AGENTS.md 和 shells/ACADEMIC_WRITING_KIT.md，用里面自带的科研写作教具和检查脚本帮我改这份草稿：先跑脚本找出长句、翻译腔、自造词和排版毛病，再按对应的文章类型改写并开启「屏蔽旧思路」从头复查一遍，每轮自动留备份，改完发我确认。
```

![外骨骼工作台界面预览](docs/assets/preview.png)

---

## 一、装在电脑上能帮你干什么

1. **打开干净零负担，由你正在聊的 AI 亲手带你试出第一张卡片**  
   平时在 AI 侧栏打开「外骨骼」，界面干干净净、只留简洁的状态提示，不堆杂乱按钮。第一次打开时只需点一下「让左边的 AI 带我试一次」（或直接随口问一句），正在和你对话的 AI 会先问清你平时最常用的场景，当场替你办成第一件小事，并在右侧面板亲手点亮对应的第一张真卡片给你看。以后照常聊天就行，有记忆要沉淀、有手机要连、有改动要撤销或有进度要拍板时，对应卡片自动浮现，没事时安静待命；熟手也能随时点右上角「功能面板」按需自选。

2. **换不同的 AI 软件，记忆一直在自己手里**  
   平时交代过的个人习惯、写作口味、房间声学数据、项目背景，全部存成透明可读的纯文本文件放在你自己电脑里。今天用 Gemini、明天用 DeepSeek 或 Claude，它们看到的都是同一份记忆，不用每次换软件都从头再讲一遍。不用额外下载大模型、不挑显卡，搜以前的记录瞬间出结果；不想要哪条记忆，打开页面点一下「标过时」就行。换新电脑时，点一下就能通过你自己的网盘同步文件夹（如 OneDrive、坚果云）或私人代码库把全部记忆带走。

3. **把需要反复折腾的活，做成一轮轮带备份的流程**  
   像房间音场调节、论文和答辩讲稿去 AI 味精修、批量调参数这类需要“试一下 → 看结果 → 再微调”的活，直接让 AI 帮你做成循环流程：每轮改动前自动备份当前文件，跑完把前后对比推到电脑或手机上问你满不满意。这一轮调歪了，点一下就能精确退回前面最好听或最好用的那一版；满意结束时，只把最终确认的好结果记进长期记忆，中间几十轮试错废料不会把对话越聊越乱。仓库里已经附带了两份可直接分享给朋友或同门的公开示范模板：[房间音场调校流程模板](shells/examples/workflows/acoustic-tuning-loop.json) 与 [科研去 AI 味写作教具包](shells/ACADEMIC_WRITING_KIT.md)（不绑定具体课题、不会串味，自带检查脚本和个人参考论文文件夹，不装外骨骼也能单独使用）。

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

- **问：我想把这套流程分享给不懂技术的朋友，怎么发给他最省事？**  
  答：直接把这个页面链接和一份流程模板文件（比如仓库里的音场调校模板）发给他，让他把开头那两句话直接复制发给电脑上的 AI，剩下的安装、挂接本地工具和试跑都会由他的 AI 带他一步步完成。

---

## 三、给 AI 助手与开发者的技术文档索引

*普通用户看到这里就够了。以下折叠区与 `AGENTS.md` 专为 AI 助手和开发者准备，包含精准的目录、接口、命令与扩展规范。*

- **AI 助手总入口**：[`AGENTS.md`](AGENTS.md)
- **定制循环工作流指南与示范模板**：[`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md) · [`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json) · [`shells/examples/workflows/academic-polishing-loop.json`](shells/examples/workflows/academic-polishing-loop.json)
- **科研论文与答辩讲稿去 AI 味教具包（不绑定课题、不串味）**：[`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md) · [`shells/examples/academic-writing-kit/`](shells/examples/academic-writing-kit/README.md)
- **接入任意新 AI 软件指南**：[`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)
- **复用生态插件与本机命令行薄桥指南**：[`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md) · [`shells/examples/borrow-bridge-template.mjs`](shells/examples/borrow-bridge-template.mjs)
- **一页式源码架构定位地图**：[`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md)

<details>
<summary>目录结构、命令行启动、构建测试与工程文档展开</summary>

```text
dsh-exoskeleton/
├── AGENTS.md                    # 给外部 AI 助手的一页式总导航
├── bin/exo.mjs                  # L3 轻量命令行入口（exo status / memory / bus / pair）
├── cortex/                      # 本地纯文本记忆、FTS5+目录树+PPR 搜索、多级上下文压缩、离线整理与盲审历史核查
├── daemon/                      # 单实例本地核心服务、自适应独立界面、E2EE 远程、跨宿主借力与 HTTP MCP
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
