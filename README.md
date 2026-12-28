# 外骨骼（dsh-exoskeleton）

[下载 Windows 一键安装包（v0.8.1）](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest) · [网页在线演示（点开即看）](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [配套安卓手机端 ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) · [English](README.en.md) · [AI 接入导航](AGENTS.md)

**外骨骼**是一套装在你自己电脑上的免费开源本地协作工作台，直接挂在现有 AI 软件（Antigravity、Codex、DSH、网页版 AI 等）旁边一起干活，不取代你原来的软件，也不强制改你的使用习惯。**遇到任何不会配置的地方，直接把问题或仓库链接发给你正在用的 AI 就行。**

![外骨骼工作台界面预览](docs/assets/preview.png)

---

## 一、装在电脑上能帮你干什么（v0.8.1）

1. **直接住进反重力一层侧栏，也能单独打开使用**  
   既可以双击安装 Windows 桌面版（自带贴边悬浮小标签、系统托盘与右下角轻提醒，关窗后安静待命，鼠标一碰就能探出来干活），也可以直接嵌入反重力（Antigravity）原生一层侧栏或 DSH 右侧边栏，左侧照常聊天，右侧看项目进度、方案与成品。主界面精简为「全部项目」「群聊」「项目」「本机软件」「设置」几个直观入口（低频能力收在「全部功能」里），没有待拍板事项时保持安静，不堆多余卡片。

2. **多 AI 协同群聊、多人跨机协作与开放桥接**  
   电脑上装了不止一款 AI 软件时，可以把 Antigravity、Codex、DSH 或本机已登录的网页版 AI 拉进总群或自建项目群里分工协作、互相交叉复查，支持成员管理、可读中文名称（零杂乱编码，长技术内容首屏直出结论并按需展开细节）、实时在线状态、「三句速览」定位原话、直接插入唤醒（支持多实例透明复用桥、超长会话毫秒级唤醒与持续模式工具间隙注入，绝不假报已读）与工作流态势总览，不用你在几个窗口之间反复复制粘贴传话；栏宽支持自由拖拽微调并记住你的布局与输入草稿。需要和朋友、同门一起开发时，既可以新建多人共享群，也可以把私密群按新密钥切段升级为共享群（旧私聊绝不外泄），支持单端口统一云节点一键代劳部署，或自由插拔 SSH / frp / Cloudflare / QQ / 飞书 / 钉钉等社区桥接通道：大家自由讨论不消耗任何 AI 额度，只有 `@` 某个 AI 或 `@全员AI` 时才会把漏掉的讨论一次性直插进各自电脑上的真实会话，并配有可按需展开的分工与 GitHub PR 交叉验收看板。遇到不同 AI 意见分歧时，工作台会把双方的方案和依据并排摊开，由你直接拍板定稿。

3. **普通文件夹免 Git 一键改前备份与恢复**  
   不管是写代码的项目仓库，还是写论文、做汇报 PPT、整理实验数据的普通文件夹，都已内置**本地轻量备份**。改文件前自动留底，不用装 Git，也不会在你的原文件夹里多塞杂文件；哪一步改坏了，点一下就能无损退回上一版（恢复前还会先替当前版本再留一份底，连撤销本身都能反悔）。界面顶部常驻「急停」开关，觉得 AI 跑偏随时停手。

4. **出门用 5G 加密直连电脑原会话，手机随时看电脑文件**  
   搭配开源安卓手机端 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind)，在家连同一 Wi-Fi、开手机热点或插数据线即可自动连上；出门在外只剩 4G/5G 流量时，可以通过端到端加密通道直连电脑上正在跑的原会话发消息、传照片、看回复，并支持在手机上直接回看对话里的多模态原图。在手机左下角「+」→「电脑文件」里，可以按「全部 / 图片 / PDF / 文档」直接浏览电脑最近文件，PDF 支持机内流畅翻页，最近 15 份自动缓存离线可读。  
   电脑端打开「连接手机与远程中转」，展开「查看远程连接与中转设置」即可查看当前远程入口，或填入自有云服务器地址点「一键自动部署加密中转」（免手工装客户端，自动配好并保活）；把配对链接粘贴进手机 ShellMind 后，切到移动数据核对手机实际连接状态即可。

5. **跨软件共享纯文本记忆、屏蔽旧思路与免联网离线教具**  
   你交代过的个人习惯、论文写作风格、实验背景都以透明可读的纯文本保存在自己电脑里，换不同 AI 软件不用从头再讲一遍，随时可以删改或把过时条目移入归档，换新电脑时点一下即可经自己的同步盘或私有仓库带走。想让 AI 客观挑刺、不受之前聊天思路影响时，打开「屏蔽旧思路」就能让它重新审视。  
   Windows 安装包里还直接内置了免联网**离线教具**，包含完整的科研论文与答辩讲稿去 AI 味儿指南、本地离线测稿体检工具，以及房间音场循环调校模板，断网、没梯子也能直接打开看和用。

6. **本机 AI 软件自动发现、开机自启与一键原生交互**  
   装好打开后，软件会自动检测电脑里已安装的 Antigravity、Codex、DSH 等桌面 AI 软件一键接通，不用手动填复杂路径；设置与系统托盘支持一键开启开机自启，同步目录和文稿体检支持直接呼出系统文件选择框，已归档记忆也可随时一键恢复。你电脑上已有的本地脚本或专业扩展（如本地网页面板、画板工具）也能挂进工作台，让电脑上的 AI 和手机一起复用。

---

## 二、3 分钟上手

### 方式 1：直接下载安装包（推荐，不用配任何环境）

1. **下载安装**：打开 [Releases 下载页](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest)，下载 `Exoskeleton-Setup-0.8.1.exe` 双击安装（也可以下载绿色便携 `.zip` 解压即用；请勿点击仓库页绿色的「Code -> Download ZIP」源码包）。
2. **自动发现本机 AI**：打开桌面的「外骨骼」，软件会自动识别你电脑里已装的 AI 软件并一键接通。如果电脑里暂时还没装其他桌面 AI，也可以直接点开侧栏书本图标体验免联网离线教具和本地测稿，或者填自己的模型密钥先用起来。
3. **按需连接手机**：在安卓手机或平板上安装 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind/releases/latest) 的 `.apk` 安装包，在电脑端打开「连接手机」，用手机扫码或粘贴配对链接即可打通双端。

### 方式 2：让你正在用的桌面 AI 替你装好

如果你电脑里已经在用 Antigravity、Codex、DSH、Cursor、Claude Code 或 Gemini CLI 等桌面/命令行 AI，直接把下面这句话发给它，剩下的交给它替你办完（纯浏览器网页聊天框无法直接操作本地文件）：

```text
读一下 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 里的 AGENTS.md，帮我在本机装好外骨骼并接通我当前正在用的这个 AI 软件，跑完自检后用大白话告诉我怎么开始用。
```

---

## 三、常见问题

- **问：我平时不用 DSH，只用 Antigravity / Codex / Cursor / Claude / 网页版 AI，能用吗？**  
  答：完全可以。外骨骼是独立运行在你自己电脑上的本地软件，不绑死任何一家 AI 客户端，常见桌面 AI 和已登录的网页版 AI 都能接进来共用同一套工作台与记忆。

- **问：我的论文草稿、聊天记录和项目文件会上传到别人服务器吗？**  
  答：不会。你的记忆文件、本地轻量备份与离线测稿全部保存在自己电脑硬盘里；手机用 4G/5G 远程连电脑时全程端到端加密，哪怕走自建中转服务器也只转发密文，服务器本身看不见内容。

- **问：遇到不会配的地方怎么办？**  
  答：直接把你的报错截图或想法发给你正在用的 AI，并附上本仓库链接和 `AGENTS.md`，让它帮你查原因和改配置就行。

- **问：怎么把安装包和去 AI 味儿教具发给打不开 GitHub 的同学或朋友？**  
  答：直接把 `Exoskeleton-Setup-0.8.1.exe`（或绿色便携 `.zip`）拷给他就行。里面已经自带运行环境和全套离线教具，双击装好断网也能直接看教程、本地测文稿。

---

## 四、给 AI 助手与开发者的技术参考

*日常使用看到这里就够了。以下折叠区供开发者、AI 助手与自建中转用户查阅。*

<details>
<summary>展开查看：源码目录、命令行启动、构建验证、Codex 协作与自建公网中转说明</summary>

### 文档索引

- **AI 助手总导航**：[`AGENTS.md`](AGENTS.md)
- **一页式源码架构地图**：[`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md)
- **接入新 AI 软件指南（L1 / L2 / L3）**：[`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)
- **定制循环工作流与跨界教具**：[`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md) · [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md) · [`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json)
- **复用本机工具与扩展插槽**：[`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md) · [`shells/EXTENSION_KIT.md`](shells/EXTENSION_KIT.md)
- **高级：手动配中转（阿里云学生机 / Linux 云主机 frp 指南）**：[`docs/FRP_ALIYUN_SETUP.md`](docs/FRP_ALIYUN_SETUP.md)（在工作台打开「连接手机与远程中转」→ 展开「查看远程连接与中转设置」即可填入自定义中转）
- **多人协作自建加密中继与 QQ 保底指南**：[`docs/SWARM_RELAY_SETUP.md`](docs/SWARM_RELAY_SETUP.md)（1 分钟在个人云服务器部署零依赖加密中继，或接 OneBot QQ 群保底同步）
- **Codex 与反重力双端协作与会话接续**：[`docs/design/codex-shell/start.md`](docs/design/codex-shell/start.md) · [`docs/design/codex-shell/contract.md`](docs/design/codex-shell/contract.md) · [`docs/design/verified-session-open.md`](docs/design/verified-session-open.md)
- **版本变更记录**：[`CHANGELOG.md`](CHANGELOG.md)

### 目录结构

```text
dsh-exoskeleton/
├── AGENTS.md                    # 给外部 AI 助手的一页式总导航
├── apps/desktop/                # Windows 桌面本体安装包（主窗、贴边浮窗、系统托盘与内置运行环境）
├── bin/exo.mjs                  # 轻量命令行入口（status / memory / bus / pair）
├── cortex/                      # 本地纯文本记忆、FTS5+目录树+PPR 搜索、上下文压缩与盲审屏蔽旧思路
├── daemon/                      # 单实例本地核心、统一响应式界面、AI 自动发现、普通文件夹轻量备份、E2EE 远程与 HTTP MCP
├── organs/                      # 可热插拔扩展器官（project-team / war-room / adaptive-swarm / workflow-loop）
├── shells/                      # 各宿主薄壳（antigravity / codex / dsh）、工具薄桥模板与教具包
├── core/ & parts/ & loader/     # 内核底板、零耦合零件与 DSH 兼容外壳
├── scripts/                     # 构建脚本、L2 stdio MCP 桥与跨端协作辅助命令
└── docs/                        # 架构地图、在线演示页、公网中转指南与设计契约
```

### 手动从源码启动与一键装插件（Node.js >= 24）

克隆源码后，直接运行下面这一条命令即可**自动装好本机已检测到的 Antigravity / Codex / DSH / Cursor / Claude 插件、登记源码路径并后台拉起外骨骼中枢**（已内置预编译内核，免 `npm install`）：

```bash
node scripts/bootstrap.mjs
# 等同于 npm run setup 或 npm start；只读体检加 --check，更新已装插件加 --sync
```

> 仅调试中枢本身（不自动装插件）才直接运行 `npm run daemon`；如需二次开发和运行单测，再执行 `npm install && npm run build`。

常用校验命令：

```bash
npm run typecheck
npm run check:parts
npx vitest run
node bin/exo.mjs status
```

</details>

---

## 致谢与开源协议

感谢 DeepSeek Harness (DSH)、`sprawling-agents`、`luanyujia-workbench` 与 CTM 等开源项目的思路启发。本项目基于 [MIT License](LICENSE) 开源。
