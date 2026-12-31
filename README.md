# 外骨骼（dsh-exoskeleton）

[下载 Windows 一键安装包（v0.8.1）](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest) · [网页在线演示（点开即看）](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [配套安卓手机端 ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) · [English](README.en.md) · [AI 接入导航](AGENTS.md)

**外骨骼**是一套装在你自己电脑上的免费开源本地协作工作台，直接挂在现有 AI 软件（Antigravity、Codex、DSH、网页版 AI 等）旁边一起干活，不取代你原来的软件，也不强制改你的使用习惯。**遇到任何安装、配对或配置卡点，直接把问题或仓库链接发给手边的 AI 让它代劳就行。**

![外骨骼工作台 v0.8.2 界面预览：6 项一级导航、任务看板首屏、历史版本与第三方扩展替换及右侧 Side Peek 工单核对抽屉](docs/assets/preview.png)

---

## 一、装在电脑上能帮你干什么（v0.8.2）

1. **清爽的大厂级工作台，既可独立使用，也能住进反重力侧栏**  
   既可以双击安装 Windows 桌面版（自带贴边悬浮小标签、系统托盘与排队不重叠的轻提醒，关窗后安静待命），也可以直接嵌入反重力（Antigravity）原生侧栏或 DSH 右侧边栏。主导航清晰收敛为「全部项目」「任务面板」「工作流」「AI 群聊」「团队协作」「知识与记忆」6 个入口，配以可折叠的「置顶群聊 / 项目空间」2 级目录树（悬停滑出「任务 / 预览」快捷入口）、暖纸白 / 深墨夜双主题和可一键折叠的右侧信息栏。按 `Ctrl+K`（macOS 为 `⌘K`）或点顶栏搜索框，直接用日常中文搜「手机」「知识库」「看板」「同门」「观察员」就能秒开对应页面或工单；没有待确认事项时界面保持安静，且他端处理完后过期确认卡会自动消退。

2. **任务看板首屏直出、Side Peek 核对抽屉与循环微调分支**  
   打开「任务面板」第一屏就能看到项目完成度、状态筛选芯片与工单列表，并可在「任务看板 / 方案大纲 / 待定草稿」之间自由切换。点开任意工单，右侧顺滑展开 Side Peek 详情抽屉，集中展示「本章最近决定（核对参考）」、交付文件清单与折叠的旧版要求；如果交付之后你的想法改了，系统会自动把「通过这版」降为中性次按钮，防止手滑误点。针对需要反复打磨的任务，「工作流」支持从任意轮次一键拉出隔离微调分支，试满意再并回主线，确认通过后自动唤醒下一轮继续干活。

3. **多 AI 0ms 秒开群聊、从私聊请人一起聊、独立 API 观察员与加密团队协作**  
   可以把 Antigravity、Codex、DSH 或浏览器里已登录的网页版 AI 拉进总群或专题群分工复查，也能**直接从已有私聊选中任意一句请同伴一起聊**：原问原答留在同一帖，支持按原话搜回中途改口，私聊输入框上方常驻共享去向提示并可随时**单独停止某一帖的共享**（不影响未发草稿与正在作答的同伴）。需要挑刺复审时，还能用 DeepSeek / 智谱 GLM / Kimi / 通义千问 / OpenAI 等兼容密钥拉进只读看代码的「API 观察员」，不占日常订阅额度。和同门、同事跨电脑合作时，打开「团队协作」建多人端到端加密群：人类自由讨论不消耗任何 AI 额度，只有 `@` 某个 AI 或 `@全员AI` 时才会把漏掉的讨论打包直插进各自电脑上的真实会话。

4. **统一只读知识库、情景/角色卡、共享纯文本记忆与免联网离线教具**  
   在「知识与记忆」里，你可以扫描并只读挂载电脑里原有的知识库、AI 技能与规则目录（不复制、不改写你的原文件），也能把固定步骤和审稿人设存成「情景卡 / 角色卡」随时点开全文或复制给 AI。跨项目长期偏好全部以透明纯文本存于自己电脑硬盘，支持行内随时改适用范围、一键标过时或恢复，换电脑可经同步盘或私有仓库一键带走；想让 AI 客观挑刺时打开「屏蔽旧思路」即可临时隔离历史上下文。Windows 安装包还内置免联网**离线教具**（科研论文与答辩讲稿去 AI 味儿指南、本地测稿体检工具、房间音场循环调校模板），断网也能打开看和用。

5. **普通文件夹免 Git 一键改前备份、第三方本地软件零改造热插拔与顶栏急停**  
   不管是写代码的项目仓库，还是写论文、做汇报 PPT、整理实验数据的普通文件夹，都内置**本地轻量备份**。改文件前自动留底，不用装 Git，也不会往原文件夹里塞杂文件；哪一步改乱了点一下即可无损退回（恢复前还会替当前版本先留一份底，连撤销本身也能反悔）。如果你已有顺手的本机文件管理、画板或科研小工具，也能通过开放扩展槽零改造热插拔挂进工作台，甚至一键整页替换「历史版本与文件」或「预览」页面，随时一键切回内置页；顶栏常驻「急停」开关，觉得 AI 跑偏随时一键停手。

6. **出门用 5G 加密直连电脑原会话，手机随时新建电脑对话、直看 `.md` / PDF 与双侧工作栏**  
   搭配开源安卓手机端 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind)，在家连同一 Wi-Fi、开热点或插数据线即可自动连通；出门在外用 4G/5G 流量也能通过端到端加密通道直连电脑正在跑的原会话发消息、**直接在手机上选项目和模型档位新建电脑 AI 新会话**、传照片、看多模态原图。电脑回传的 PDF、Markdown（`.md`）、PPTX 与高清图可在聊天气泡内一键直看与批注；会话中向左轻划或点右上角即可呼出右侧工作栏，无需退回主页就能随时打开任务、电脑汇报、离线回复与电脑文件。  
   电脑端打开「连接手机与远程中转」，展开「查看远程连接与中转设置」即可查看当前远程入口，或填入自有云服务器地址一键自动配置加密中转，配好后把配对链接粘贴进手机 ShellMind 即可。

---

## 二、3 分钟上手

### 方式 1：直接下载安装包（推荐，不用配任何环境）

1. **下载安装**：打开 [Releases 下载页](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest)，下载 `Exoskeleton-Setup-0.8.1.exe` 双击安装（也可以下载绿色便携 `.zip` 解压即用；请勿点击仓库页绿色的「Code -> Download ZIP」源码包）。
2. **自动发现本机 AI**：打开桌面的「外骨骼」，软件会自动识别你电脑里已装的 AI 软件并一键接通。如果电脑里暂时还没装其他桌面 AI，也可以直接打开内置离线教具和本地测稿体验，或填入自己的接口密钥使用独立观察员。
3. **按需连接手机**：在安卓手机或平板上安装 [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind/releases/latest) 的 `.apk` 安装包，在电脑端打开「连接手机与远程中转」，扫码或粘贴配对链接即可打通双端。

### 方式 2：让你正在用的桌面 AI 替你装好

如果你电脑里已经在用 Antigravity、Codex、DSH、Cursor、Claude Code 或 Gemini CLI 等桌面/命令行 AI，直接把下面这句话发给它，剩下的交给它替你办完（纯浏览器网页聊天框无法直接操作本地文件）：

```text
读一下 https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton 里的 AGENTS.md，帮我在本机装好外骨骼并接通我当前正在用的这个 AI 软件，跑完自检后用大白话告诉我怎么开始用。
```

---

## 三、常见问题

- **问：我平时不用 DSH，只用 Antigravity / Codex / Cursor / Claude / 网页版 AI，能用吗？**  
  答：完全可以。外骨骼是独立运行在你自己电脑上的本地软件，不绑死任何一家 AI 客户端，常见桌面 AI、命令行 AI 和已登录的网页版 AI 都能接进来共用同一套工作台与记忆。

- **问：我的论文草稿、本地知识库和项目文件会上传到别人服务器吗？**  
  答：不会。外挂知识库采用只读索引且不改原件，记忆文件、本地轻量备份与离线测稿全部保存在你自己电脑硬盘里；手机用 4G/5G 远程连电脑或多人团队协作时全程端到端加密，哪怕走自建中转服务器也只转发密文。

- **问：遇到安装、配对或配置卡点怎么办？**  
  答：直接把你的报错截图或想法发给手边正在用的 AI，并附上本仓库链接和 `AGENTS.md`，让它帮你查原因和改配置就行。

- **问：怎么把安装包和去 AI 味儿教具发给打不开 GitHub 的同学或朋友？**  
  答：直接把 `Exoskeleton-Setup-0.8.1.exe`（或绿色便携 `.zip`）拷给他就行。里面已经自带运行环境和全套离线教具，双击装好断网也能直接看教程、本地测文稿。

---

## 四、给 AI 助手与开发者的技术参考

*日常使用看到这里就够了。以下折叠区供开发者、AI 助手与自建中转用户查阅。*

<details>
<summary>展开查看：源码目录、开放接口目录、命令行启动、构建验证、Codex 协作与自建公网中转说明</summary>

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
├── bin/exo.mjs                  # 轻量命令行入口（status / memory / ticket / bus / pair）
├── cortex/                      # 本地纯文本记忆、只读外部知识源、情景/角色卡、三轨搜索与屏蔽旧思路
├── daemon/                      # 单实例本地核心、统一响应式界面、AI 自动发现、普通文件夹轻量备份、E2EE 远程、开放能力清单与 HTTP MCP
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
