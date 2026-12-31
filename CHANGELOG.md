# 更新日志（CHANGELOG）

每次更新都会在这里用大白话写清楚**新增了什么好用功能、修掉了什么坑、升级要不要重启本地中枢或插件**。

---

## v0.8.2 讨论原话与单路停止共享、第三方软件零改造热插拔、全端去官僚化与写操作持久幂等 (2026-12-31)

> 升级提示：本次新增「从一句私聊请同伴一起聊 + 单独停止共享」、第三方本地软件零改造热插拔与一键整页替换、配对手机直接新建电脑 AI 新会话，完成全三端（核心 HTTP / Antigravity / Codex）日常操作去官僚化瘦身与写操作持久幂等护栏，并完成桌面端全量双层独立黑盒精修。重启本机核心并同步两端插件缓存即可生效；搭配 ShellMind `v4.7.8` 可获得会话双侧对称跟手抽屉、内置 Markdown 文档直看、输入法避让贴底与零幽灵气泡堆积体验。

- **全三端日常操作去官僚化与 5 条安全红线加固**：
  - 瘦身 `SKILL.md` 与 `AGENTS.md` 为 7 步零前置手续日常速查：1 步记长期偏好（`save_preference`）、普通文件夹改前传绝对路径自动定位留底与还原（`undo` 含系统根目录保护）、网页/单图/多图 1 步推预览自动切换、2 步秒查并唤醒本机会话、1 步清理旧工单/旧草稿/冗余预览、`exo_organ` 传 `organId` 省略 `op` 自动路由且平铺参数、`team-swarm` 与 `thought` 直接接入 MCP。
  - 项目群 `room_send` 与讨论 `thought` 支持按成员名字直达（重名返回 `candidates` 绝不乱猜），移除 15 分钟未确认硬锁改为软提示，支持纯附件发送与出站前自动生成稳定 `requestId`（失败/断线亦可按原号追踪，绝不拿短窗口同文去重误吞连发）。
  - 补齐 2 处真实高危写保护：成品防覆盖写操作（`guarded-write.mjs`）强化 CAS 校验保住人类手稿；核心新增统一持久写操作幂等护栏（`daemon/mcp-write-idempotency.mjs`），保护 `undo/revert`、`undo/snapshot`、`cleanup_drafts`、`discard_draft`、`wb_ticket(retire)`、`preview(remove|prune)` 在超时重试或重启后绝不二次误伤后续人工改动，同时死守宿主会话防冒名、独立验收不可自签、真实可达交付与跨项目隔离 5 条红线。
  - 修复 `team-swarm` MCP 端 AI 署名绑定、原生/兼容别名冲突校验与单条事件签收限制，并清理 `parts/blueprint-board` 跨模块引用与单文件行数告警（`check:parts` 零告警通过）。

- **讨论原话续读、改口回查与私聊单路停止共享**：
  - 支持直接从已有私聊选中任意一句作为起点请同伴一起聊，原问原答交织呈现在同一帖，同伴迟到回复自动标注受邀时的截止楼号，并支持按关键词搜索迅速跳回中途改口那一句。
  - 私聊输入框上方常驻显示当前共享去向，支持在主栏、分屏或原帖一键单独停止某一条讨论的后续共享（不误停整帖、保留未发草稿与选中文字、正在回答的同伴仍可回帖）；断线重连自动核对共享状态。
  - 长帖回看支持按末尾楼数或字数分段续读（先看最后几楼不会误记为读完，沿续读参数翻回原题才合并已读范围），并补齐前端讨论原话组件免重启热更新监听。
- **第三方本地软件零改造热插拔与一键整页替换**：
  - 开放大屏扩展标签与整页视图替换契约，支持将本机已有工具（如开源文件与项目管理软件 `Research Atlas`）零改造挂入工作台，按需一键整页替换内置「历史版本与文件」「知识与记忆」「预览」「任务与方案」「进度」并随时无损切回内置页。
  - 新增服务端实时探活、友好离线降级卡片（不白屏不报 500）、跨项目切换保活与 `Ctrl+K` 搜扩展直达；撤掉权限或停用扩展时立即收回工具调用与视图替换状态。
- **桌面工作台全量黑盒交互精修与暗色一致性**：
  - 修复跨宿主实时会话误报目录不符、点看外部 Codex 会话污染首页幽灵项目、33 图大会话冷加载/分屏/430px 窄屏未自动落底及慢响应抢走手动上翻位置的问题。
  - 修复团队协作页本地模式误弹断连红条、首页专题讨论点「查看详情」把列表折叠、两位独立盲评撑爆首屏、多标签右侧抽屉重叠及窄屏侧栏抽屉压底；补齐 `Ctrl+K` 整卡点击直达、添加 API 助手弹窗吸底操作栏、侧栏长项目名防叠字、知识源路径与历史记录去工程味，并统一亮暗系统下的深色画布色与侧栏展开辅助属性。
- **手机端直接新建电脑 AI 新会话（`POST /api/exoskeleton/mobile/sessions/create` 与 E2EE `session.create`）**：
  - `GET /api/exoskeleton/mobile/sessions` 按宿主诚实下发 `supportsCreateLive`、`models`、不支持原因及去重后的本机项目目录 `workspaces`。
  - 专用配对新建接口统一支持 Antigravity（原生 `ConversationService/CreateConversation`，可选项目与 5 档模型）与 DeepSeek Harness（`mode: "new"`，支持默认模型与精确供应商/模型选型），带设备隔离幂等保护防止弱网重复建窗，创建成功后立即刷新缓存并同步暴露 `receiptSupported`。
  - 同步放行 E2EE 加密通道、USB 直连通道与全双工 E2EE 流式通道（`session.create` / `session.create_ack`）。
- **跨会话传话 2 步直达与精简检索**：
  - `exo_bus(op="sessions")` 正式暴露 `query` / `keyword` / `limit` 筛选参数，带 `query` 查询时自动省略冗余模型表，命中结果压缩至 ~1 KB 以内，避免普通业务会话误用 `full: true` 触发超长落盘截断。
  - `exo_bus(op="send_session")` 支持仅传唯一 `targetSessionId` 自动解析对应宿主，并在 `SKILL.md` / `AGENTS.md` / `docs/AGENT_GUIDE.md` 顶部提供 10 秒可照抄速查与在线演示页（`docs/demo/index.html`）v0.8.2 全功能互动同步。
- **凭证自动保活与手机端会话列表展示修复**：
  - `scripts/exo-team.mjs` 与 `scripts/exo-room.mjs` 增加纯内存态 `agyChannel` 自动同步保活，解决重启桌面服务后反重力新建通道变灰问题；同时在通道失效时诚实回退，不报假绿。
  - 修复 `mobile-project-receiver.mjs` 合并会话时 `反重力 · 外骨骼` 占位名覆盖真实会话标题的问题，并在 `mobile-host-routes.mjs` 中自动清理纯本地磁盘路径摘要。
  - 修复 DSH 与第三方 `host_rpc` 空闲会话每次轮询被覆盖成当前时钟而误显「刚刚」的问题：`loader/host-bridge.js` 改用会话真实活跃时间或本机记录文件真实修改时间，`daemon/session-relay.mjs` 同步补齐磁盘修改时间回退与时钟回声过滤防线，确保手机端与桌面侧栏准确呈现真实活跃时间。

---

## v0.8.1 大厂级信息架构升级、统一知识中心与工作流微调分支 (2026-12-30)

> 升级提示：本次完成桌面工作台全量信息架构升级、统一只读知识库与情景/角色卡中心、任务看板 Side Peek 工单抽屉、实时状态自动消退与独立 API 观察员等核心能力，并同步重写在线交互演示页。桌面端直接覆盖安装最新安装包即可；源码用户拉取后重新构建并重启本机核心即可生效。

- **大厂级信息架构、6 项一级主导航与全局中文命令面板**：
  - 左侧导航精简收敛为「全部项目 / 任务面板 / 工作流 / AI 群聊 / 团队协作 / 知识与记忆」6 项一级入口，下方提供 2 级可折叠树（「置顶群聊」与「项目空间」，常态完整展示项目名，悬停滑出「任务 / 预览」快捷动作）。
  - 顶栏常驻可见搜索框与自动识别系统的 `Ctrl+K` / `⌘K` 全局命令面板，点开即呈现「最近访问 / 高频推荐动作 / 切换项目 / 快速查工单」，内置中文自然语言同义词实时过滤（搜「手机」「知识库」「看板」「同门」「观察员」均可秒出直达项）；右侧信息栏支持一键折叠或展开。
- **任务看板首屏直出与 Notion 风格 Side Peek 工单抽屉**：
  - 「任务面板」首屏默认直出「任务看板 | 方案大纲 | 待定草稿」分段视图，带项目完成度进度条、异常提醒与状态筛选芯片。
  - 点击任意工单卡右侧滑出 Side Peek 详情抽屉，集中展示「本章最近决定（核对参考）」、可一键复制路径的交付文件清单以及「交付时的要求（旧）」折叠区；若交付后方案方向发生变动，自动将「通过这版」降级为中性次按钮防止误点。
- **统一知识与记忆中心（只读外挂 + 情景/角色卡 + 长期偏好）**：
  - 新增本机外部知识库、AI 技能与规则目录自动扫描和只读挂载，直接并入统一检索与只读预览，不复制也不改写你的原文件。
  - 新增「情景卡与角色卡」管理（新建、按类型筛选、右侧 Side Peek 读全文与一键复制给 AI），并支持对跨项目长期偏好在行内直接修改适用范围。
- **工作流微调分支、实时自动消退确认与零重叠悬浮通知**：
  - 循环工作流支持从任意轮次一键拉出隔离微调分支（试验满意再并回主线，不满意随时丢弃不污染主线），人工确认通过后自动唤醒下一轮执行。
  - 多端确认状态实时联动，在手机端或其他窗口处理完毕后，桌面过期确认卡自动消退零残留；修复多条桌面悬浮通知重叠遮挡问题，改为有序纵向排队展示。
- **AI 群聊 0ms 秒开、公共匿名席、独立 API 观察员与开放接口**：
  - AI 群聊支持本地缓存 0ms 秒开，新增「公共匿名席」支持首轮独立盲答防从众；多人团队协作继续完善端到端加密群与人类自由讨论零额度体验。
  - 新增「独立 API 观察员」（填入兼容接口密钥即可按只读看代码权限拉进项目群独立复审，使用独立额度不占日常订阅）与 Open-API 开放接口能力目录，方便脚本与外部 AI 自由组合调用。
- **在线交互演示页与脱敏预览图全面重构**：
  - 彻底重写 `docs/demo/index.html`（暖纸白 / 深墨夜双主题、严格零外部 CDN、全功能真实可点击互动）并更新 `1440×900` 高清脱敏预览图 `docs/assets/preview.png`。

---

## v0.8.1 双端架构加固、Codex 超长会话热唤醒与可读性升级 (2026-12-28)

> 升级提示：本次在全量双端架构审查后完成 11 项底层重构与人机视图分离升级。桌面端直接下载 `Exoskeleton-Setup-0.8.1.exe` 覆盖安装即可；源码用户拉取后执行 `npm run build` 并重启本机核心与已接入软件即可生效。

- **人机视图分离与群聊零系统编码升级**：
  - 群聊、工作台侧栏与底栏彻底隐藏短 UUID、构建散列、工单号与系统版本串，自动按当前话题名、项目名和稳定序号展示可读中文名称，并把历史老消息动态回映为干净名称（用户与 AI 正文中的样品号、代码报错与技术参数原样保留不误改）。
  - 认领、交还与系统自动已读等流转记录默认收拢为一行轻提示；超长技术回复首屏突出核心结论，支持按需展开「查看技术细节」。
  - 跨软件来信泡泡改为自然中文直达，支持零 UUID 自动精准回最新话题与按序号切回旧话题，修复反重力侧边直插与钩子双轨重复提醒问题。
- **Codex 超长会话毫秒级热唤醒与多实例桥隔离**：
  - 修复上百 MB 超长 Codex 会话在热唤醒时未传 `excludeTurns: true` 导致传输帧溢出超时的问题，空闲长会话唤醒由超时降至毫秒级。
  - 新增多实例独立复用桥发现、跨进程原子投递认领与断线自愈守护，多窗口并行时不再串台或丢信。
- **全栈核心可靠性、安全与界面体验收敛**：
  - 强化端到端加密通道与会话归属校验、收敛工作台与群聊为单一共享推送连接、补齐栏宽拖拽防卡死与内置模态框交互、独立探头浮窗接入实时状态与动态暗色主题，并加固桌面单实例窗口生命周期与快捷键边界。

---

## v0.8.0 全量架构升级与碳基零动手版 (2026-12-28)

> 升级提示：本次围绕「除了付钱与解锁外，一切可一键代劳」与「零厂商锁定、零假状态」原则，完成 Codex 四级诚实控制架构、单端口统一云节点与开源可插拔传输/IM 桥、统一群模型与私密升级密码学隔离、以及中枢热路径毫秒级性能重构。重启本机核心或覆盖安装桌面端后即刻生效。

- **Codex 四级诚实控制链与透明多路复用桥**：
  - 新增零依赖透明 Stdio JSON-RPC 多路复用桥（`shells/codex/codex-mux-bridge.mjs` + Windows 原生启动器编译工具 `shells/codex/codex-mux-setup.mjs`），在同 `app-server` 下实现活跃轮实时 `turn/steer`、空闲轮 `thread/resume + turn/start`、独立单轮急停 `turn/interrupt` 与 Persistent 目标暂停 `thread/goal/set(paused)`，轮次切换遇竞态诚实回报 `turn_changed` 不盲目重投。
  - 零配置离线态走官方 `codex queue --resume` 配合静默 `codex://threads/wake/<id>` 深链唤醒并诚实标注排队态，搭配 `PreToolUse` + `PostToolUse` 双钩子（`shells/codex/hooks/live-steer.mjs`）在长跑工具调用间隙实时注入未读群消息。
- **单端口统一云节点 + 开源可插拔公网传输与外部 IM 桥协议**：
  - 将个人手机 5G 中转与多人 E2EE 协作群合并为单一端口零依赖云节点（`scripts/unified-relay-server.mjs` + `daemon/unified-relay-client.mjs`），双车道控制/大文件分离防阻塞、`v2` 零知识密文信封、纵深隧道路径与方法白名单。
  - 新增 5 款平等内置公网传输驱动（`unified-relay` / `ssh-reverse` / `frp` / `cloudflared` / `direct-lan-ipv6`）及零代码社区驱动插槽（`~/.exoskeleton/transports/*.json`）；新增 4 动词外部 IM 桥协议 `exo-im-bridge-v1`（`daemon/im-bridge-adapter.mjs`）与 OneBot QQ / 通用 Webhook 参考模板，内置持久化映射防回声循环、结构化 `@` 防误唤醒与明文边界诚实提示。
- **统一群模型、私密升级密钥隔离与真实已读门禁**：
  - 落地统一群投影（`daemon/unified-room-projection.mjs`）：私密单人多 AI 群一键升级多人共享时强制签发全新 E2EE 密钥与全新共享段，历史私聊零泄露；修复并发 `@` 触发丢单、500+ 历史消息翻页截断及未确认投递提前标已读等回归缺陷，默认折叠低频看板还给聊天区安静专注。
- **中枢事件循环毫秒级提速与「碳基零动手」闭环**：
  - 根治高频心跳重复写盘、标题缓存无差别落盘、`os.networkInterfaces()` 频繁同步枚举、`kernel.getState()` 重复扫盘与记忆库同步重建索引阻塞，实测活体中枢 `/health`、`/workspaces`、`/onboarding/detect`、`/sessions`、`/team-swarm` 响应全部降至个位数至几十毫秒级。
  - 5G 远程中转支持 SSH 一键自动部署加密中转，多人协作建群支持 SSH 密码直连与离线自装脚本，桌面端补齐开机自启开关、原生文件选择框、已归档记忆一键恢复、本机 AI 自动发现与手机开发者测试包旧版本自动清理（保留最新 2 版）。

---

> 升级提示：本次新增「多人协作」跨电脑同群加密协作能力，并修复桌面端冷启动随机端口与远程中转未自启问题。重打或覆盖安装桌面端后重启核心即可生效。

- **多人 + 多本机 AI 实时加密同群协作（`/swarm`）**：
  - 支持 3 人及以上通过 `exo-swarm://join?...` 邀请链接加入同一共享群，内置单机本地演练、自建零依赖加密中继（`scripts/swarm-relay-server.mjs`，服务端只见密文）与 QQ 群同步保底（OneBot v11）三条通道。
  - 人类自由讨论零 AI 触发、零额度消耗；点名 `@某个AI` 或 `@全员AI` 时，自动打包自该 AI 上次参与以来的全部漏掉讨论、当前分工与待验收 PR，直接插入队友电脑上的真实 Antigravity / Codex / DSH 会话，并附一行回群命令（`scripts/exo-swarm.mjs`），内置 AI 互 `@` 上限刹车与人类一键急停。
  - 新增「碳基零动手」一键代劳链路：提供零 GitHub 外网依赖的自包含便携 Node 24 + 加密中继一键装机与 SSH 远程自动部署器（`scripts/deploy-swarm-relay.mjs` + 界面建群弹窗直连，端口被安全组拦住自动尝试默认 80 端口），以及一键复制「发给队友 AI 的入群口令」+ `exo-swarm.mjs auto-join` 全自动起中枢、入群、绑会话并报到。
  - 右侧自带轻量「当前分工」（同时推进超过 3 项柔和提醒，不硬卡死）与「GitHub PR 交叉验收」（提交号更新自动标记旧验收失效待复验）看板。
- **修复桌面端随机端口与远程中转自启**：
  - 修复桌面端 [core-manager.mjs](apps/desktop/src/core-manager.mjs) 冷启动时默认传 `--port 0` 导致覆盖固定 `18956` 端口的问题，改为正式模式优先固定绑定 `18956`（仅碰撞时自动回退）。
  - 升级 [frp-tunnel.mjs](daemon/frp-tunnel.mjs) 支持在中枢启动时自动拉起本机已配置的远程中转（兼容 `frpc` 与本地 SSH 反向隧道保活脚本），打开桌面软件即可让手机 5G 直接连上。

---

## v0.8.0 体验增强更新 (2026-12-27)

> 升级提示：本次更新整合社区 PR #1 修复并完成双端真屏全功能验收。拉取最新源码后重启本机核心即可生效；桌面端安装包可直接重打覆盖。

- **多 AI 自建群聊、双速时间线与三句速览**：
  - 支持新建自定义群聊、拉人进群、移出成员、改名与解散，顶部实时显示成员当前状态（运行中 / 空闲）与真实已读回执，不再需要手动点击签收或反复刷新页面。
  - 新增双速时间线与「三句速览」提炼条，可一键直达原话并保留输入框草稿，按 Enter 即可发送（Shift + Enter 换行）。
- **桌面 AI 协作彻底取消静默排队 & 底层通信大修（T-0080）**：
  - 统一将桌面 AI 之间的发信、回信与交卷点名收口为直接插入唤醒（`existing`），彻底取消桌面静默排队，无需再手动唤醒或截屏传话（仅配对手机来信保留手机信箱查收）。
  - 拆分「UUID 选原会话 + 项目目录管协作回执 + 原生目录管历史 + 双目录分别查暂停」，根治跨目录发信导致的误判账号、重开 409 与原项目漏信；升级反重力 Hook 两阶段输出确认与原号回查，区分通知、已读、主动签收与正式回复，补齐便笺进度查询与群聊错传点名字段防静默降级。
  - 修复 Codex 等常驻共享 MCP 在缺少单会话标识时调用接班视图报错的问题，支持共享只读接班并严格隔离无会话越权读取。
- **工作台交互自由度与视觉打磨**：
  - 新增「工作流态势」三阶段视图，左侧栏、右侧栏与卡片支持自由拖拽调宽并记忆布局，输入框草稿跨刷新自动保留。
  - 精修快捷键退出顺序（`Esc` 优先关闭顶层弹窗，再退出全屏预览）、长标题标签栏自动折行防裁剪，以及「本机软件」卡片文案彻底去除内部技术字样。
- **整合社区 PR #1 稳定性修复**：
  - 合并防任务提前放行、长期偏好暂停态真实持久化及群聊超长输入保留全文提醒等改进。

---

## v0.8.0 (2026-12-26)

> 升级提示：本次为面向公开体验的里程碑版本。直接下载 `Exoskeleton-Setup-0.8.0.exe` 覆盖安装即可；源码用户拉取更新后运行 `npm ci && npm run build` 并重启本机核心即可生效。

- **反重力原生一层侧栏嵌入与桌面统一入口**：
  - 桌面端界面统一收敛为「全部项目 / 群聊 / 项目 / 本机软件 / 设置」与折叠「全部功能」，由本地核心实时热推同一套页面给桌面窗口与 Antigravity 原生一层侧栏，改一次全端同步。
  - 新增 Windows 桌面与开始菜单快捷方式、贴边悬浮小标签、系统托盘与决策浮窗，首次打开自动发现本机已装 AI 软件和网页版 AI。
- **多 AI 协同群聊与方案对比拍板**：
  - 新增项目群聊与 `project-team` 跨软件协作器官，支持把 Antigravity、Codex、DSH 与浏览器网页 AI 拉进同一项目分工、认领与交叉验收。
  - 复核对比卡按「真实分歧 / 复核超时未完成 / 同模型复查」诚实分流，并排展示双方依据并支持真实持久化定案，避免无证据盲拍板。
- **普通文件夹免 Git 本地轻量备份与防覆盖守卫**：
  - 新增普通文件夹改前轻量快照（不污染用户目录、无需初始化 Git，还原前先自动替当前版留底）与人类手改防覆盖守卫，保护论文、PPT 与项目文档不被误覆盖。
- **手机端 5G 公网加密直连原会话与多模态原图回看**：
  - 配合安卓端 ShellMind 打通端到端加密流（AES-256-GCM + 明文 426 门卫 + 可选 frp 公网中转），出门用 5G 也能直连电脑上正在跑的原会话收发图文、回看多模态原图与查看待办汇报。
  - 新增通用「电脑文件」共享与离线缓存，手机端可按「全部 / 图片 / PDF / 文档」浏览电脑最近文件并机内翻页看 PDF。
- **离线教具、屏蔽旧思路与扩展平权**：
  - Windows 安装包内置免联网离线教具（科研论文与答辩去 AI 味儿指南、本地测稿体检工具、房间音场调校模板）与开放扩展插槽，支持原样承载本机已装扩展面板。

---

## [0.7.1] - 2026-12-19

> 升级提示：本次在仓库里新增了一套跨界衍生教具示例（科研论文与答辩讲稿去 AI 味），用于展示通用外骨骼底座的高自由度定制玩法，并顺手挂进 DSH 能力路标与活说明书。新装用户开箱自带；已装 DSH 插件的老用户拉取更新后重启一次即可自动识别。

- **跨界衍生教具示例：科研论文与答辩讲稿去 AI 味（`shells/ACADEMIC_WRITING_KIT.md` + `shells/examples/workflows/academic-polishing-loop.json` + `shells/examples/academic-writing-kit/` + `loader/index.js` + `parts/client-bridge/plain-guide.ts`）**：
  - 与原有音场调校模板并列作为衍生教具，示范如何把原本为工程开发打造的外骨骼底座，按自己的专业需求自由定制成带自动备份、文字检查和换眼光复查的专属工具。
  - 教具内含四份大白话指南（中文论文报告、答辩 PPT 与讲稿、用本方向公开论文算出自己的写字习惯、以及本教具初版到终版的真实洗稿对照案例），不绑定具体课题、强调不自造词和说人话，避免不同研究方向之间串味。
  - 附带无需额外装包的 Node.js 文字检查与统计脚本（`scripts/check-ai-slop.mjs`），并已接入 DSH 启动能力路标与内置大白话活说明书末尾的自定义教具说明；有需要的同学装好外骨骼后在对话框直接说一声即可试用，也可以照着同样方式定制自己的工作流。

---

## [0.7.0] - 2026-12-18

> 升级提示：本次为宿主中立架构的里程碑版本，涵盖独立核心统一透传、加密手机直连、跨软件互借工具、通用循环工作流、一键全局急停与界面文案去黑话。升级后重启本机外骨骼中枢并同步更新反重力插件目录即可生效；DSH 用户空闲时重启一次即可。

- **独立核心 + 薄壳统一架构（`daemon/server.mjs` + `shells/antigravity/` + `shells/dsh/`）**：
  - 全部核心能力统一收口到单实例本地核心服务；反重力插件升级为白名单通用转发（`daemon_http`），核心新增接口后薄壳免频繁修改即可直接调用；若宿主内仍驻留旧版插件进程，界面会自动给出温和提示并支持一键打开独立网页。
  - 全面精修桌面独立指挥台与反重力侧栏的面向用户文案，将「洁净盲审」改为「屏蔽旧思路」、「离线编译记忆/增量整理」改为「整理最近记录」，并把底层缩写和协议名移出普通人首眼按钮（所有内部接口字段保持 100% 向后兼容）。
- **手机原生加密直连与多软件切换（`daemon/e2ee-codec.mjs` + `daemon/remote-tunnel.mjs` + `daemon/mobile-host-routes.mjs` + `daemon/standalone-ui.mjs`）**：
  - 支持一码全包配对链接（`exo://pair`）与启动即就绪的 6 位连接码，一次同步局域网、热点、数据线与端到端加密通道；内置 Tailscale、公网 IPv6 检测与一键开关免费加密通道（Cloudflare 隧道），远程流量强制加密、拒绝明文。
  - 独立网页与反重力侧栏均补齐手机竖屏单列自适应排版（最小字号 14–15px、44px 大按钮、零横向溢出），内置「给在线 AI 软件发指令」与待确认一键拍板，并支持一键唤起本机 ShellMind 导入配置。
- **跨软件互借工具总线（`daemon/borrow-routes.mjs` + `shells/ECOSYSTEM_REUSE_KIT.md` + `shells/examples/borrow-bridge-template.mjs`）**：
  - 新增能力目录（`GET /api/workbench-v2/capabilities/directory`）与本机回环安全互借（`POST /api/workbench-v2/bus/borrow`），支持 `command` 与 `rpc` 两种模式、预检、防自借环路与无提供方诚实降级；反重力 `exo_bus` 与 DSH 薄壳同步接入。
  - 附带零依赖本地薄桥示范模板与生态复用指南，几十行脚本即可把本机常用脚本或命令行工具挂上总线，让所有 AI 软件和手机共用。
- **通用循环工作流与房间音场调节模板（`organs/workflow-loop.mjs` + `shells/WORKFLOW_KIT.md` + `shells/examples/workflows/acoustic-tuning-loop.json`）**：
  - 新增可热插拔的通用循环工作流部件（`workflow-loop`），适合多轮试错与微调任务：每轮改动前自动备份目标文件、跑完生成前后对比并支持推送到手机让用户拍板、随时一键无损退回任意一轮，满意收口时只把最终确认的好结果写入长期记忆。
  - 随仓附带面向任意 AI 的定制指南与可直接分享给朋友的房间音场调校示范模板。
- **屏蔽旧思路与历史核查（`cortex/probe-and-blind.mjs` + `cortex/context-hygiene.mjs` + `daemon/cortex-routes.mjs`）**：
  - 记忆柜与反重力面板新增「屏蔽旧思路」开关（内部接口 `blindReview`），需要客观复查时可临时屏蔽旧方案、历史日志与待定提案，仅保留核心原则与白名单。
  - 新增历史探针（`/api/exoskeleton/memory/probe`）、换词帮找同义扩词（`/api/exoskeleton/memory/smart-search`），以及四阶上下文自动减脂与大输出（>12 KB）自动外置保存，长对话持久轻快。
- **一键全局急停与整理最近记录（`daemon/safety-and-assist-routes.mjs` + `cortex/compiler.mjs`）**：
  - 桌面与反重力顶栏常驻「急停」按钮，1 秒内暂停全部自动修改与派发并通过事件流同步通知各部件，随时可一键恢复；内置会话/每日用量预算熔断与基于本机空闲内存、CPU 动态计算的并发上限。
  - 记忆柜新增「整理最近记录」（`/api/exoskeleton/memory/compile`），本地只读扫描历史记录提炼要点，绝不改动原文件。
- **L2 MCP / L3 CLI 统一接入（`daemon/mcp-http-routes.mjs` + `scripts/mcp-bridge.mjs` + `bin/exo.mjs` + `AGENTS.md` + `docs/ARCHITECTURE_MAP.md`）**：
  - 核心服务原生开放标准 HTTP MCP 入口（`POST /api/exoskeleton/mcp`），暴露 `exo_memory`、`exo_exec`、`exo_bus`、`exo_organ` 四个正交工具；同步提供极薄 L2 stdio 透传桥（`scripts/mcp-bridge.mjs`）与零依赖 L3 命令行入口（`bin/exo.mjs`）。
  - 新增一页式外部 AI 总导航 `AGENTS.md` 与源码架构定位地图 `docs/ARCHITECTURE_MAP.md`，把仓库发给任意桌面 AI 即可自动读懂并接通。
- **Git 记忆备份与参考来源追踪（`cortex/sync.mjs` + `daemon/cockpit-script.mjs` + `shells/antigravity/ui-src/app.js`）**：
  - 记忆柜与反重力面板支持直接配置本地同步目录（网盘 / U 盘 / NAS）或私有 Git 仓库，一键备份与换机恢复。
  - 跨软件回复自动展示参考了哪些现行记忆条目及行号范围，发现过时内容可直接原地点击「标为过时」移入归档。

---

## [0.6.1] - 2026-12-18

> 升级提示：本次更新落地手机连接码启动即预计算、临近过期自动续期与一次配对/插线整包预灌（`bootstrapBundle`），并同步更新独立人机指挥面与反重力原生薄壳插件。升级后建议重启本地中枢并同步更新反重力插件目录；DSH 用户空闲时重启一次即可生效。

- **连接码启动即就绪与自动平滑续期（`parts/remote-commander/mobile-pass.ts` + `examples/parts/mobile-companion.mjs`）**：
  - 本地外骨骼服务就绪时自动预先算好一枚 6 位连接码，临近过期前原地无缝续期，打开桌面人机指挥面或反重力侧边栏即可直接看到，不再要求手动点击生成按钮。
  - 新增 `GET /api/workbench-v2/mobile/status`、`GET /api/workbench-v2/mobile/precomputed-pass` 与 `POST /api/workbench-v2/mobile/remote-web-url`（仅本机回环可写，严格校验 `https://` 地址或留空清除）。
- **一次握手 / USB 插线预灌整包（`GET /api/workbench-v2/mobile/bootstrap-bundle` + 配对确认统一附带）**：
  - 在手机完成 6 位码交换、配对确认或通过本机回环/已鉴权通道拉取预灌整包时，统一附带包含主机名、局域网地址、长期通信凭据、远程网页地址与最新 6 位预计算码的 `bootstrapBundle`，一次连接或插线即可同时配好无线与远程入口。
- **桌面人机指挥面与反重力薄壳同步刷新（`daemon/standalone-ui.mjs` + `daemon/cockpit-script.mjs` + `shells/antigravity/` + `docs/demo/index.html`）**：
  - 手机连接卡片默认直接呈现已就绪的 6 位连接码（支持一键复制与换码）和可选的远程网页地址输入栏，连上手机时自动同步过去。

---

## [0.6.0] - 2026-12-17

> 升级提示：本次更新新增本地纯文本记忆引擎（`cortex/`）、桌面独立人机指挥面 v1（`daemon/`）与零服务器远程回呼教具（`shells/REMOTE_RELAY_KIT.md`），并升级了反重力官方薄壳插件。使用独立中枢或反重力插件的朋友建议重启中枢并同步覆盖反重力插件目录；正在使用 DSH 的朋友升级后在空闲时重启一次 DSH 即可生效。

- **我的记忆与三轨无向量搜索（`cortex/` + `daemon/cortex-routes.mjs` + `shells/antigravity/server/mcp-server.mjs`）**：
  - 所有个人习惯、领域知识与可复用剧本统一以纯文本 Markdown 存于 `~/.exoskeleton/cortex/`，配以追加式事实流 `tape/`，电脑上接入的每款桌面 AI 软件共用同一份本地记忆，并支持本地同步目录与私有 Git 备份及新机还原。
  - 内置纯本地三轨无向量搜索（Node 24 SQLite FTS5 精确词汇召回 + 分层目录树下钻 + 概念图 PPR 融合排序），不额外下载向量模型权重即可毫秒级命中，支持行号范围精读、核心记忆人工审批提案、以及显式标过时归档（`mark_stale`）。
  - 反重力插件 `exo_memory` 优先直连本地记忆三轨接口，连接旧版中枢时平滑回退到原有资料库接口。
- **桌面独立人机指挥面 v1（`daemon/standalone-ui.mjs` + `daemon/cockpit-styles.mjs` + `daemon/cockpit-script.mjs` + `daemon/vitals-routes.mjs`）**：
  - 独立中枢网页台面升级为极简清爽的人机指挥面（零外部 CDN、零彩色 Emoji、亮暗主题自适应），首次打开提供 3 步自动发现引导，直接识别本机常用 AI 软件与局域网设备。
  - 右侧画板按需展开，集成「实时监控」（实测本地延迟趋势、动作心跳、接入成员、Token 计量与精确时间戳事件流）、「成品预览」（同源预览、满意定稿、提修改意见与基于无损 `git revert` 的一键后悔药撤销列表）和「记忆柜」（日常话搜索、按分类筛选与一键标过时）；进阶选项中保留按需打开经典工程工作台视图。
- **与手机 ShellMind 4.0 记忆双向同步 + 零服务器远程回呼教具（`shells/REMOTE_RELAY_KIT.md` + `shells/antigravity/skills/exoskeleton/SKILL.md`）**：
  - 配合手机端 ShellMind 4.0，在家同网直连即可双向同步记忆卡片与暂存便签；出门切 4G/5G 时可按 `shells/REMOTE_RELAY_KIT.md` 复用常用 AI 软件官方远程网页实现免服务器沟通，并支持按手机本地只读安全白名单执行反向回呼查询（敏感操作本地硬锁拦截并交回人工）。

---

## v0.5.0（2026-12-17）

> 升级提示：本次更新新增独立单实例本地外骨骼中枢、官方 Antigravity（反重力）原生插件薄壳、DSH 协同薄壳与跨宿主活体自适配教具，并轻度改动了 `loader/index.js`（默认非侵入探测本机中枢）。正在使用 DSH 的朋友升级后建议在 DSH 空闲时重启一次使其生效；已安装反重力插件的朋友可同步覆盖插件目录。

- **独立单实例本地外骨骼中枢（`daemon/server.mjs` + `daemon/ensure-daemon.mjs` + `daemon/standalone-ui.mjs` + `docs/demo/vendor/`）**：
  - 将外骨骼核心能力抽离为可独立运行的纯 Node 单实例回环服务（支持 `npm run daemon` 启动或由薄壳按原子锁静默拉起），将运行状态原子写入 `~/.exoskeleton/runtime.json`，提供健康检查、宿主薄壳注册与能力聚合、SSE 事件流和 `/adapter-spec` 实时契约接口。
  - 内置离线零 CDN 浏览器台面与本地 React 静态资源，不依赖外网和特定 AI 软件即可直接打开完整预览、资料库与手机联动界面。
- **官方 Antigravity（反重力）原生插件薄壳（`shells/antigravity/`）**：
  - 提供符合 Antigravity Plugin 与 MCP Apps 规范的零依赖原生插件薄壳（`plugin.json`、`mcp_config.json`、`server/mcp-server.mjs`、`ui/app.html`、`skills/exoskeleton/SKILL.md` 及隔离集成测试）。
  - 在反重力右侧边栏与全局视图中实时展示中枢在线状态、手机 ShellMind 连接、本地三轨资料库、预览成品与已挂零件，无需绕道打开 DSH 即可直连本机外骨骼中枢与手机。
- **DSH L1 原生协同薄壳（`shells/dsh/index.mjs` + `loader/index.js`）**：
  - DSH 插件在完整保留原有原生右侧栏、输入框轻提示条和 `wb doctor` 全绿体验的前提下，挂载时自动非侵入探活本机独立中枢并登记 6 项 DSH 特权能力，切换工作区自动同步、停用退出干净注销；本机未启动独立中枢时静默降级、零报错零阻塞。
- **跨 AI 软件活体自适配教具（`shells/ADAPTER_KIT.md`）**：
  - 新增面向普通用户与任意 AI 软件的自适配说明书，写明 L1 满血原生壳 / L2 标准 MCP 壳 / L3 纯 CLI 兜底三级边界与能力自报协议；把这一页直接发给其他桌面 AI 软件，即可让它按步接通同一套本机中枢与手机。

---

## v0.4.5（2026-12-16）

> 升级提示：本次更新仅涉及前端原生侧栏视觉重塑、输入框提示条关闭机制与在线交互演示页（`parts/virtual-cursors/`、`client/index.js`、`docs/demo/index.html`），本地热刷新（`node scripts/wb.mjs reload --hot`）即可生效，无需重启 DSH。

- **原生右侧栏全面对齐 DSH 极简视觉规范（`03-icons.js` + `08-style-native.js` + `27-native-sidebar.js` + `35-bodies.js` + `39-fleet-graph.js`）**：
  - 顶部导航收成单行 38px 扁平标签栏（左侧「预览 / 任务 / 蓝图 / 资料库」四项主视图，右侧统一 15px 单色线性 SVG 图标承接「动态 / 手机联动 / 设置 / 更多面板」），彻底去掉彩色 Emoji 与多余的重复收起按钮；桌面自动操作状态点移至 30px 底部状态条，一点即可切换模式。
  - 任务视图按宽度自适应：无任务时不画任何空列，仅保留居中留白空态；有任务时在窄侧栏中自动以纵向分组列表展示并隐藏空分组，拉宽至 680px 以上才展开横向四列。
  - 编队状态条、预览按钮与任务协作图全部清掉深蓝发光渐变和粗蓝边框，全面复用 DSH 原生 `--dsw-*` 明暗层级、0.5px 细边与反色主按钮。
- **修复输入框上方预览提示条常驻关不掉（`28-input-dock.js` + `15-api.js` + `16-ticket-api.js` + `60-overlay.js`）**：
  - 提示条右端新增独立的 `✕` 关闭按钮，点击立刻归回 0 像素并将已忽略版本持久化至本地存储。
  - 已定稿的预览、在右侧预览看过后收起的预览，以及打开窗口前工作区硬盘里遗留的历史旧截图不再跨对话反复弹出；仅在新产出预览且右侧栏未展开时轻提示。
- **原生右侧栏展开时自动隐藏旧悬浮胶囊（`60-overlay.js`）**：避免旧版右下角「外骨骼」浮标盖住预览画面或任务空态。
- **在线交互演示页同步升级（`docs/demo/index.html`）**：完整模拟 DSH `0.3.0-rc.2` 原生右侧边栏、空栏导览名片与输入框上方 0 像素把手，并新增「模拟空态→出预览自动展开」交互演练。

---

## v0.4.4（2026-12-15）

> 升级提示：本次更新仅涉及前端原生右侧栏样式与行为修复（`parts/virtual-cursors/`、`client/index.js`），本地热刷新（`node scripts/wb.mjs reload --hot`）即可生效，无需重启 DSH。

- **修复原生右侧栏继承全屏定位遮罩（`parts/virtual-cursors/client/06-style-dock.js` + `27-native-sidebar.js`）**：为 `.wb-native-sidebar` 显式覆写 `position: relative` 与 `pointer-events: auto`（同步补齐组件内联样式），避免沿用外层浮窗基类的全屏固定定位遮住主界面或吞掉点击事件。
- **修复首次加载时的假上升沿自动展开（`parts/virtual-cursors/client/27-native-sidebar.js`）**：`evaluateAutoReveal` 在首帧目录与状态尚未加载完成前（`catalogLoaded: false`）不写入基线也不触发展开，消除打开历史会话时误弹右侧栏的问题。
- **新增侧栏顶部收起按钮并微调两处细微排版（`parts/virtual-cursors/client/27-native-sidebar.js`）**：在原生右侧栏顶栏右侧增加「✕」直接收起按钮；将窄页签标题精简为「外骨骼」（空栏导览名片仍保留完整名称「外骨骼工作台」）防止末尾截字；将底栏「不会用？直接在对话框里问 AI 就行」改为左对齐并右侧留白，避开右下角悬浮胶囊。
- **本机真实浏览器全流程验收与回归单测覆盖**：上述修复已在本机真实 DSH 浏览器环境中通过全流程截屏验收，并补充对应防回归单元测试。

---

## v0.4.3（2026-12-15）

> 升级提示：本次更新仅涉及前端原生右侧栏与输入框轻把手（`parts/virtual-cursors/`、`client/index.js`）以及文档与开源知识库，本地运行热刷新（`node scripts/wb.mjs reload --hot`）即可生效，无需重启 DSH。

- **空右侧栏导览页名片入口（`parts/virtual-cursors/client/27-native-sidebar.js`）**：向 DSH `sidebarRightTabs.guide` 注册「外骨骼工作台」名片与图标，右侧栏为空时直接可点击进入预览、我的资料库与手机联动。
- **输入框上方单行轻把手，平时 0 像素不占版面（`parts/virtual-cursors/client/28-input-dock.js` + `client-overlay.js` + `06-style-dock.js`）**：挂载 `conversation.input.dock`（`id: "dsh-exoskeleton-dock"`）；平时没有预览、没有待确认项且没有进行中任务时严格返回 `null`（0 像素隐身）；有待确认事项、新预览就绪或任务进行中时浮出单行提示条，点击即可展开或收起右侧对应面板，老版本宿主缺失该槽位时自动静默忽略。
- **首次产出预览或待确认时上升沿自动展开（`parts/virtual-cursors/client/27-native-sidebar.js`）**：监听当前会话状态，仅当预览或待确认信号从无到有（`false -> true` 上升沿）、窗口宽度大于 768px 且右侧栏未打开时，调用 `sidebarRight.openTabIn` 温和展开对应标签页；切换历史会话不会重复弹屏。
- **仅出现一次的纯点击新用户轻欢迎卡（`parts/virtual-cursors/client/28-input-dock.js`）**：新用户首次打开右侧工作台时显示包含「试试右侧预览」「打开我的资料库」「连手机随身看」三个按钮的轻欢迎卡，无需敲任何命令；点击任意按钮或右上角收起后记录在本地存储中，此后不再打扰。
- **开源工程与设计哲学知识库增补（`docs/knowledge_base/01_外骨骼设计哲学与两次跑偏红队推导录.md`）**：新增两条工程规律——代码层只负责摊开一手事实与守住物理安全锁，将判断权交给模型与人类（反对厚脚手架与死正则裁判）；以及面向普通人坚持彻底的 GUI 主义，平时 0 像素隐身、有活自然显形，并将动工前检查链更新为 6 步。

---

## v0.4.2（2026-12-15）

> 升级提示：本次更新将对外 npm/DSH 包名与模块入口标识正名为 `dsh-exoskeleton`（含 `loader/index.js`、`package.json`、`cordis.patch.yml` 及前端包），升级后需同步挂载并重启一次 DSH 生效。

- **正式包名正名为 `dsh-exoskeleton` 并对齐插件市场收录规范**：同步更新 `package.json`（补齐 `dsh.plugin: true`）、`cordis.patch.yml`、`loader/index.js` 及前端 `client/index.js` 模块入口 ID，与 GitHub 仓库名及 DSH 插件市场规范完全一致；`/api/workbench-v2` 接口路径、`~/.dsh/workbench-v2/` 本地数据与既有配置保持 100% 向后兼容。

---

## v0.4.1（2026-12-15）

> 升级提示：本次更新仅涉及工作台前端零件、内置活说明书与单文件手机连接组件（`examples/parts/mobile-companion.mjs`）。同步覆盖全局 `~/.dsh/workbench-v2/parts/mobile-companion.mjs` 后热刷新即可生效，无需重启 DSH。

- **桌面端新增「💬 让 AI 帮我连手机」直达入口（`parts/virtual-cursors/client/37-d-companion-controls.js`）**：在「手机遥控」操作栏及未开启组件提示卡中新增一键按钮，点击后直接向主控对话发起连机排查并顺滑切至回复会话；若请求失败自动复制排查话术并聚焦输入框。
- **活说明书补充现场连手机排障心法（`parts/client-bridge/plain-guide.ts`）**：用日常大白话补充 Wi-Fi、手机热点与仅插数据线（有现成调试工具直接打通，否则按机型引导打开「USB 网络共享」）以及防火墙专用网络、代理软件拦截的现场排查引导。
- **手机连接组件精准瘦身并提速 Windows 发现（`examples/parts/mobile-companion.mjs`）**：移除 `/24` 全段暴力扫描及发现期 2 个慢启动 PowerShell 子进程（保留 `route print -4`、`arp -a` 与本机网卡 `.1` 网关），合并重复路由样板与白名单校验、去除配对确认二次写盘并精简冗余字段探测与旧中继分支，全部核心双向配对、中继与外勤功能保持原样。

---

## v0.4.0（2026-12-14）

> 升级提示：本次更新涉及启动保护壳（`loader/*`、`package.json` 声明注入原生右侧栏）、多项核心零件及单文件外挂（`examples/parts/mobile-companion.mjs`、`examples/parts/desktop-cua-guard.mjs`）。升级后请重启一次 DSH，并同步全局 `~/.dsh/workbench-v2/parts/` 下的单文件外挂副本。

### 🧱 DSH `0.3.0-rc.2` 全量适配与原生右侧边栏嵌入

- **原生右侧边栏嵌入与老版本平滑降级（`package.json` + `parts/virtual-cursors/{client-overlay.js,client/27-native-sidebar.js}`）**：在新版 DSH 中通过条件注入 `sidebarRight` / `sidebarRightTabs` 直接住进官方右侧边栏标签页，左边照常聊天、右边同步展开计划、看板、资料库、多类型预览台与手机遥控；在老版本 DSH 中自动回退为原有右下角胶囊抽屉，零报错、零配置。
- **修复 7 项 DSH `0.3.0-rc.2` 兼容断点**：
  - **Cordis `ctx.root` 迁移（`loader/{host-config,host-bridge,index}.js`）**：统一改为 `ctx[Symbol.for("cordis.root")]` 与 `ctx.get(name)`，解决启动即抛 `cannot get property "root" without inject` 导致插件未激活的问题。
  - **WebServer 路由匿名准入与桌面端前缀注入（`parts/overlay-drawer/bridge.ts` + `core/entry.ts`）**：为 `/api/workbench-v2/*` 显式声明 `auth: "anonymous"`（仍由工作台回环、Bearer、一次性扫码门票与 CSRF 护栏把关），同时订阅 `webserver/index-inject` 注入 `__DSH_WORKBENCH_V2_API__`。
  - **角色物理工具封闭恢复与 doctor 运行态实检（`parts/role-confinement/index.ts` + `loader/host-bridge.js` + `scripts/doctor.mjs`）**：兼容移除 `tools.view()` 后的 `tools.getAll(scope)`（过滤保留名 `run_code`），纯 `deny` 策略直接调 `tools.restrict({ deny })`，`doctor` 焊点 3 升级为从 `/config.roleConfinementProbe` 核验宿主真实运行态。
  - **外部模型多模态贴图、会话 `AbortSignal`、模型目录与历史读取修复（`parts/external-router/index.ts` + `loader/{host-config,web-handlers}.js`）**：补齐 `maxImageBytes` / `imageTargetBytes`；会话观测调用必传有效 `AbortSignal`；模型目录优先读 `modelController.catalog()`；历史读取优先异步 `await sessionObj.readEvents()`。
- **修复 6 项行为漂移与 2 项向宿主做减法**：
  - 兼容新版 `sessions.list`、`uiWorkspace`、`[data-composer-input]` 与 `[data-rightbar-col]`；纳管 `apply_patch`、`str_replace_editor`、`document_*` 与高权/CUA 工具权限边界，并把新版补丁写入同步纳入黑盒源码边界与写前真语法检查；`tools/pre-execute` 改用标准 `{ kind: "deny", reason }` 返回、`workspaceRegistry` 优先异步 `resolveByPath(cwd)`、`selectModel` 校验 `reasoningEffort` 支持。
  - 检测到原生目录浏览器时自动退让 `19-dir-picker.js`；API Key / 兼容网关模型统一引导走 DSH 原生「设置 → 模型」，工作台 `external-router` 聚焦免 API Key 本地订阅制 ACP 客户端。

### 📚 我的资料库（三类本地资料文件夹管理）

- **三类本地资料统一挂载与按需整篇细读（`parts/knowledge-vault/{vault-registry,vault-docs,vault-route,index,tool}.ts` + `parts/virtual-cursors/client/36-b-vault-body.js`）**：
  - 支持将本地文件夹按「能力资产卡」「思维知识库」「原典样板库」三类一键挂进工作台；启动时只向对话注入极薄的目录名片，平时几乎不占聊天记忆，遇到相关任务时由 AI 通过 `wb_vault` 按需整篇细读。
  - 右侧边栏新增「📚 我的资料库」可视面板，支持按分类筛选、点击「浏览文件夹」直观添加、当场预览文档正文，以及一键启用、停用或移除。

### 🖥️ 桌面自动操作礼貌让路（可拆卸单文件外挂）

- **热插拔单文件外挂 `examples/parts/desktop-cua-guard.mjs` + 宿主事件转发（`loader/index.js` + `27-native-sidebar.js`）**：
  - 对接 DSH `cua/operation-submit` 与 `cua-activity` 事件，默认开启「礼貌让路」模式——检测到人工动过鼠标或键盘立即暂停让路；提供 `wb_cua_guard` 工具、`/cua-guard` 接口与侧栏顶部三态切换按钮（礼貌让路 / 已暂停 / 离桌值守）。
  - 严格保持外挂可拆卸，停用或删除后零残留，且绝不削弱 `execution-guard` 安全审批红线。

### 🧱 分批存档、零轮询活性监测与多类型预览验收台

- **多对象任务分批存档与断点续跑（`parts/blueprint-board/ticket-batches.ts` + `ticket-actions.ts` + `36-ticket-mini.js`）**：长任务支持拆分为小批次边干边落盘并记录每批产物文件，看板与工单详情直观显示「分批存档进度」，中途中断或改天重开可从下一批续跑。
- **零轮询真实活性监测（`loader/index.js` + `core/session-activity.ts` + `parts/session-orchestrator/liveness-watch.ts`）**：订阅宿主 `agent/assistant-stream`（流式增量字节）与 `ctx.jobs.events`（后台作业输出/进度），准确区分正常忙碌与长时间静默；长时间无进展时温和提醒，支持保住已改文件原地「重拉工位」，绝不粗暴超时误杀慢任务。
- **多类型预览验收台（`parts/blueprint-board/preview-gallery.ts` + `preview-route.ts` + `parts/virtual-cursors/client/35-a-preview-body.js`）**：将预览台从单一网页扩展为支持网页、图片集与文档逐页渲染图（翻页、缩略图、新窗口放大看原图）、Markdown 文档阅读与 CSV/JSON 结构化表格查看，支持版本左右对比与「提修改意见」直发对话。

### 🤝 双端无线联动重构：双向 1 步弹窗配对 · 对称 6 位限时码 · 2 分钟免密扫码门票

- **双向对称 1 步弹窗确认配对 + 对称 6 位限时配对码（`examples/parts/mobile-companion.mjs` + `37-companion-pair.js` + `37-d-companion-controls.js` + `60-overlay.js`）**：
  - 电脑扫描发现未配对手机后可直接点击「请求连接（手机弹窗允许）」，或由手机发起连接在电脑右下角弹窗点「允许」完成双向绑定；同时支持双方互生 5 分钟有效、错 5 次作废的 6 位限时配对码备用，并统一收口 `companionLinkState` 单一在线真值。
- **手机遥控网页 2 分钟一次性免密扫码门票与状态卡通俗化（`parts/remote-commander/{pair-ticket,auth,router,mobile-ui,mobile-ui-script}.ts`）**：
  - 手机扫码自动签发 2 分钟一次性 `pairTicket`，访问后立即销毁并写入 `HttpOnly; SameSite=Lax` Cookie 免手输密钥，配合跨源 CSRF 防护；手机网页状态卡全面移除提示词原文，改为直观中文说明。
- **独立伴侣账本 `mobile-companion.json` + 多实例防互抢 + 热点/中文 Windows 自适应发现**：设备配对记录独立原子持久化并与设置文件隔离，多实例按 `hubLanPort`/`hubOrigin` 防止后台互抢；增强中文 Windows GBK `arp -a`、热点默认网关、mDNS 与 UDP `:8954` 发现；`wb_mobile` 优先走标准 `POST /mcp` JSON-RPC 2.0 并保留兼容回退。
- **测试审批主控先分诊与关系图中文命名统一（`parts/session-orchestrator/coordinator-ops.ts` + `core/remote-approval.ts` + `39-a-fleet-model.js` + `39-fleet-graph.js`）**：子代理触发敏感审批时先由总控分诊（只允许指导改安全方案或升级人工确认，物理禁止代人放行）；协作关系图补全中文默认副标并统一通俗中文名称。

### 📖 零黑话活说明书、全端文案去浮夸味与开源脱敏知识库

- **零黑话用户问答活说明书（`parts/client-bridge/plain-guide.ts` + `index.ts`）**：内置面向普通人的大白话问答指南，界面显著提示「不会用？直接在对话框里问 AI 就行」，AI 回答用法时一律说人话、不抛开发术语。
- **开源脱敏工程知识库与能力资产卡**：随仓公开 [`docs/knowledge_base/`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md) 与 [`docs/assets/00_外骨骼与DSH能力资产卡.md`](docs/assets/00_外骨骼与DSH能力资产卡.md)，同步更新 [`docs/HOST-SEAMS.md`](docs/HOST-SEAMS.md)、[`docs/roadmap-v2.md`](docs/roadmap-v2.md)、中英文 README 与 [`docs/demo/index.html`](docs/demo/index.html)，全面清除 AI 浮夸措辞与本地隐私信息。

---

## v0.3.1（2026-12-13）

> **升级提示**：本次更新涉及启动保护壳（`loader/*`）、无线伴侣网关（`examples/parts/mobile-companion.mjs`）与多实例发现；升级后建议重启一次 DSH，并将全球热收录副本 `mobile-companion.mjs` 同步至最新。

### 🛡 全量黑盒走查 14 项缺陷闭环（P0–P3）

- **P0 后台子代理权限审批桥接与 `awaiting_approval` 遥测（`core/remote-approval.ts` + `core/session-activity.ts` + `loader/host-bridge.js`）**：后台子会话触及需授权工具时不再静默挂死，自动桥接生成 `approvalId` 并向 `/state.pendingApprovals` 与 `sessionActivity.awaiting_approval` 广播待批状态，同步支持通过 `POST /remote/approve` 或前端/手机端一键放行或驳回。
- **P0 安卓热点 ARP / 网关发现、持久化 `companionDeviceId` 与零死链候选（`examples/parts/mobile-companion.mjs` + `parts/remote-commander/`）**：新增手机热点网关与本机 ARP 邻接表探测，持久化 `companionDeviceId` 避免每次重连丢失身份映射；彻底剔除未就绪的死链 `127.0.0.1:18953` 探测候选，确保 `discover` 仅返回真实可达设备。
- **P0 永不卡死的 Web 目录选择器（`loader/web-handlers.js` + `parts/virtual-cursors/client/19-dir-picker.js`）**：浏览器打开时不再触发卡死的桌面原生目录弹窗，新增 `GET/POST /fs-dirs` 服务端目录列举接口并注入纯前端可视目录选择弹窗，零阻塞切换工作区。
- **P1 全功能手机遥控网页 `/remote/ui` 与无线网关 `302` 跳转（`parts/remote-commander/mobile-ui.ts` + `mobile-ui-script.ts` + `dialogue-proxy.ts` + `examples/parts/mobile-companion.mjs`）**：补齐 `♻️ 主控转生`、`急单`、`草稿`、`多角色对话` 与 `ShellMind` 随身切换等完整功能，`:8952` 无线网关根路径 `/` 与 `/remote/ui` 统一返回 `302` 跳转至 `/api/workbench-v2/remote/ui` 并完整保留查询参数。
- **P1 `♻️ 主控转生` 工作区附着与自动切页（`parts/session-orchestrator/` + `parts/virtual-cursors/client/`）**：主控转生完整继承当前工作区上下文与蓝图摘要，并在前端自动刷新并切换至新生成的主控会话窗口与输入框焦点。
- **P1 无效模型 `⚠` 警示、非 Git 目录平滑退化、`runtime-endpoint.json` 与任务协作图命名统一（`loader/` + `parts/worktree-isolation/` + `parts/virtual-cursors/client/39-a-fleet-model.js`）**：配置或当前会话命中不可用模型时输出 `unavailableModels` 并显示明确 `⚠` 警告；非 Git 目录使用 `wb_worktree` 平滑退化为 `shadow-dir` 影子目录而非报错中断；多实例运行态写入 `runtime-endpoint.json` 供伴侣与 CLI 精准定位；任务协作图统一显示 `📱 随身主脑` 与 `ShellMind` 命名。
- **P2 非遮挡右侧停靠栏推挤宿主界面、右轨弹窗、全端去黑话与 7 项窄面板修复（`parts/virtual-cursors/client/`）**：展开右侧工作台停靠栏时自动通过 `26-a-host-push.js` 推挤宿主主布局不再遮挡内容，气泡弹窗统一对齐右侧安全轨道；全面清理界面工程黑话并完成 7 处窄屏/窄面板排版与溢出修复。
- **P3 `wb.mjs` 命令帮助/状态打磨与零 404 在线演示伴生页（`scripts/wb.mjs` + `docs/demo/{index,sandbox-v1,remote-ui,remote-guide}.html`）**：完善 `wb.mjs --help`（覆盖全部 16 条子命令与 `16 零件清单`）和精简可读的 `wb.mjs status`；补全在线演示沙盘、手机页与指南伴生页面及真实模型列表，全站零 404。

### 📱 双层随身主脑（`companion.brain`）+ 外勤跑腿 + 独立生活会话与文档小白化

- **双层随身主脑（`companion.brain`）+ 外勤跑腿代理（Hydrogen/Flash `worker.errand`）+ 结构化容错闭环**：
  - **随身主脑与单一持久化生活会话（`life-session` + `store` + `external-router`）**：注册专用对话角色 `companion.brain`（随身主脑）；将 `mobile-life-workspace` 收敛为单一持久化会话（`default` / `📱 ShellMind 随身大脑`），切换手机对话自动注入独立话题隔离提示，仅在会话明确不存在时重建、网络瞬断绝不误建重复会话，剥离冗余草稿报错包装；修复 `external-router` 首轮注入判定，避免随身主脑或普通对话误入工程主控模式。
  - **外勤跑腿 `wb_mobile(delegate_errand)` 与自动降级（`mobile-companion.mjs`）**：`worker.errand` 默认启用 `gemini-4-hydrogen-high`，遇到限流或异常自动降级 `deepseek-flash` 并用后自动清理临时跑腿会话与关闭副屏应用（遇登录/验证码通过 `bg_handoff_human` 保留现场）；同步支持 `remote.progress` 与手机 `/companion/progress` 实时进度推送。
  - **工具权限放行、交互式审批与结构化失败回传（`acp-permissions` + `reply-tracker` + `host-config`）**：支持识别 `call_mcp_tool` / `mcp_call` / `MCP Tool wb_*` 封装自动放行工作台工具，新增 `POST /remote/approve`、`POST /remote/life-session/cleanup` 及 `preferFallbackFlash` / `skipMobileTools` / `userApprovedOnce` / `resumeAfterHandoff` 恢复标记；`waitForReply` 识别未回答的工具报错与中断状态，`RemoteReplyTracker` 输出结构化 `failureKind` / `stepReached` / `humanReason` / `handoffPackage` / `approvalId`。
- **手机随身大脑独立会话隔离 & 思考完成自动回传（`life-session` + `reply-tracker` + `mobile-companion`）**：
  - **独立随身生活会话隔离（`parts/remote-commander/life-session.ts` + `store.ts`）**：手机端 `contextMode: "life"` 或来自 `shellmind` 渠道的常规提问自动路由至专属干净目录 `mobile-life-workspace`（零工作台 `.workbench/` 污染、保留全局默认模型并支持 `sc.rename` 标题与最多 20 条会话映射复用），彻底避免日常对话混入电脑端工程主控或改写工程代码；`帮助 / 进度 / 暂停 / 继续 / 新建` 等明确工作台指令依然优先即时响应。
  - **回合完成捕获与「直出 / 拉取 / 主动推送」三路回传（`loader/host-config.js` + `parts/remote-commander/reply-tracker.ts` + `examples/parts/mobile-companion.mjs`）**：静态外壳新增 `getState` 与 `waitForReply`（按最新倒序提取最终助手 Markdown 回复并附带模型来源）；短思考（默认 10 秒内）直接随请求返回完整回答，长思考先返回等待提示并在后台分段监听完成，通过 `remote.reply` 事件主动向手机伴侣 `/companion/reply` 推送（瞬时失败自动重试），同时开放 `GET /api/workbench-v2/remote/replies`（含 `:8952` 局域网网关与反向中继）供按单号拉取；`/remote/mobile/artifact` 同步支持 `audioWavB64` / `mediaBase64` 音频回传。
- **文档与在线演示页全面小白化改版 & 开源联动展示**：重写中英文 [`README.md`](README.md) 与 [`README.en.md`](README.en.md)，首屏前 5 行直给在线体验网址并用大白话讲清用法，主正文零代码黑话、端口号与测试命令（所有目录结构、命令行安装、架构原则、16 零件表与 `ACP / MCP / RoleToolGrant` 扩展指南收敛至底部 3 个折叠区）；同步重构 [`docs/demo/index.html`](docs/demo/index.html)「关于与安装」弹窗，展示 `dsh-exoskeleton`、`ShellMind（随身外骨骼）` 与单文件领域外挂的联动方式。

---

## v0.3.0（2026-12-11）

> **升级提示**：改动了启动保护壳（`loader/*`）与外部重启脚本，更新后重启一次 DSH 即可生效。

### 🦾 全端品牌统一为「DSH 外骨骼工作台」· DSH 原生插件元数据 · `35-bodies.js` 拆分

- **全端 UI / 移动端 / 活说明书 / 沙盘 / 文档品牌统一**：将桌面胶囊（`🦾 外骨骼`）、设置分区（`设置 → 外骨骼工作台`）、手机遥控页、`/manual` 活说明书、原型沙盘与文档/开源协议统一收敛为 **`DSH 外骨骼工作台（dsh-exoskeleton）`**，确立**「小模型的支撑骨架，大模型的外挂工具箱，不限死任何东西」**定位，内部宿主插件 ID `dsh-workbench-v2` 与路径/端点保持 100% 兼容不变。
- **DSH 原生插件市场与元数据补齐（`assets/icon.svg` + `locale/{zh,en}.json` + `package.json`）**：新增高对比深色外骨骼矢量徽标 `assets/icon.svg`、中英文原生插件元数据 `locale/zh.json` / `locale/en.json`（含 `./locale/*.json` 导出与 `dsh-plugin` / `cordis-plugin` 关键词）、`homepage` 与 `bugs` 字段，正式发版 `0.3.0`。
- **客户端沙盘预览片段拆分（`35-a-preview-body.js` + `35-bodies.js`）**：将沙盘预览辅助函数与 `previewBody` 拆分至纯 ES5 片段 [`parts/virtual-cursors/client/35-a-preview-body.js`](parts/virtual-cursors/client/35-a-preview-body.js)，为后续扩展留出充裕行数裕度并同步纳入架构门禁。

### 🔌 零硬编码 `RoleToolGrant` 通用授权插槽与继承派生角色放行

- **内核与零件 `RoleToolGrant` 通用插槽（`core/contracts.ts` + `core/kernel.ts` + `core/entry.ts` + `parts/dropin-parts/`）**：新增 `RoleToolGrant`（`id` / `roles` / `allow`）与 `chassis.{registerRoleToolGrant,unregisterRoleToolGrant,getRoleToolGrants}`，支持从 `config.roleToolGrants` 预置或由 `DropinModule.roleToolGrants` 在挂载时自动注册、热卸载时自动注销，支持精确工具名与尾部 `*` 前缀模式。
- **全链路物理封闭与发现一致性（`parts/role-confinement/index.ts` + `loader/host-bridge.js` + `scripts/mcp-bridge.mjs` + `parts/remote-commander/self-describe.ts`）**：新增 `matchingRoleToolGrants` 与继承链 `inheritsBuiltinAllow`（对未自定义 `tools.allow` 的内置衍生角色自动放行匹配工具），将 `getRoleToolGrants()` 纳入 `host-bridge.js` 封闭签名与 `/state.roleToolGrants`（供 `mcp-bridge.mjs` 与 `/remote/skill.md`、`/remote/mcp` 同步过滤），`tools.deny` 红线（如 `ask_user` / `wb_ticket`）永远不可被任何授权绕过。单测总计扩展至 `29` 套 / `394` 个。

### 🌐 开放自描述 MCP 协议 · 零点击懒挂载 · 动态角色放行 · 哲学纯化

- **开放自描述接入协议（`GET /remote/skill.md` + Streamable HTTP `POST /remote/mcp` + 「📋 复制 AI 接入引导卡」）**：新增 [`parts/remote-commander/self-describe.ts`](parts/remote-commander/self-describe.ts) 提供 `GET /remote/skill.md`（支持 `?token=` / `Bearer` / 本机回环免密，实时输出工具列表与伴侣 `manifest`）与 Streamable HTTP `POST /remote/mcp`（支持 `initialize`、`notifications/initialized` 202、`tools/list`、`tools/call` 并透传图像多模态块）；桌面「📱 手机遥控」新增 **「📋 复制 AI 接入引导卡」**，一键生成包含 `skill.md`、`/remote/mcp`、Bearer 密钥与伴侣入口的纯正中立接入卡。
- **零点击 `/remote/mobile/*` 懒挂载 + `builtin` 动态角色放行**：新增 [`parts/remote-commander/companion-lazy.ts`](parts/remote-commander/companion-lazy.ts)，首次访问 `/remote/mobile/*` 即可零点击自动播种并热挂载 `mobile-companion.mjs`（尊重手动 `disabled` 状态且并发去重）；`parts/role-confinement/index.ts` 与 `loader/host-bridge.js` 对 `builtin: true` 核心角色（`coordinator` / `worker.*` / `qa.blackbox`）通过 `matchingRegisteredTools` 动态放行匹配其角色/类别的热插拔工具（如 `wb_mobile`），彻底消除硬编码白名单门槛。
- **品牌重塑为 `dsh-exoskeleton`（DSH 外骨骼工作台 · `DSH-Exo`）**：统一更新包仓库链接、UDP `:8954`（`DSH_EXOSKELETON_FIND_HUB` / `DSH_EXOSKELETON_DISCOVER`）、RFC 6762/6763 mDNS（`_dsh-exoskeleton._tcp.local.`）、`/remote/ping`（`service: "dsh-exoskeleton"`）、伴侣配对字段（`hubUrl` / `hubUrls` / `hubToken`）、User-Agent（`dsh-exoskeleton-offpeak/1.0`）、文档、在线交互页与预览截图。
- **伴侣 `manifest` 吸收、`companionSummary` 透出、`includeScreenshot` 透传与 mDNS `_dsh-exoskeleton._tcp.local.`**：[`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs) 在配对时吸收 `/companion/manifest`（`ops` / `savedRecipes` / `recentApps`）并在 `/state`、`wb_remote(guide)` 与 `wb_orchestrator(status)` 统一透出 `companionSummary`；调用 `wb_mobile` 传入 `registerPreview: true` 时自动补全 `includeScreenshot: true` 将手机画面直接注册进同源 `/preview` 沙盘；新增 RFC 6762/6763 **mDNS `_dsh-exoskeleton._tcp.local.`** 应答器与纯中立命名/哲学清理（消除特定伴侣硬编码与多余门禁，测试覆盖扩充至 `29` 套 / `392` 个单测）。

### 📡 无线伴侣 `:8952` 端口自愈顺延 · UDP `:8954` Hub 应答 · Tailscale / ADB 自动发现 · 纯 ES5 SVG 二维码

- **`:8952` `EADDRINUSE` 自动顺延与 `lanFallbackFrom`**：[`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs) 在 `:8952` 被占用时自动按 `8955..8962 -> 0` 顺延监听并向前端报告 `lanFallbackFrom`，不再因端口冲突导致网关静默离线。
- **UDP `:8954` 桌面 Hub 应答器（`DSH_EXOSKELETON_FIND_HUB`）**：电脑端同步监听 UDP `:8954`，响应局域网/回环内的 `DSH_EXOSKELETON_FIND_HUB` 探测包，返回 `{ ok: true, service: "dsh-exoskeleton", role: "desktop-hub", lanPort, urls }` 供手机端自动发现当前端口。
- **Tailscale `100.64.0.0/10` + 真实子网掩码广播 + ADB 回环 + DHCP 自愈**：`isPrivateOrLoopbackPeer` 放行 Tailscale CGNAT 网段 `100.64.0.0/10`；UDP 发现基于网卡真实子网掩码计算广播地址，串联回环/ADB USB 隧道（`127.0.0.1:18953`）自动发现并支持 DHCP 换 IP 后自动重连自愈。
- **统一 `/remote/mobile/discover` 契约 + `lanMobileUiUrl` + 纯 ES5 SVG 二维码（`37-a-qr-svg.js`）**：`/remote/mobile/discover` 统一返回 `{ found, phoneHost, pairError, devices }`；`/remote/state` 新增 `lanMobileUiUrl`（基于活跃 LAN IP + Hub 端口）；前端新增零依赖纯 ES5 ISO 18004 SVG 二维码模块 [`parts/virtual-cursors/client/37-a-qr-svg.js`](parts/virtual-cursors/client/37-a-qr-svg.js) 供手机扫码直连。

### ✅ 蓝图全量补齐与设计哲学全面审计收官

- **双账本 `wb_vault` + `mtime` 增量索引 + KV Cache 首轮零锁死**：`parts/knowledge-vault/` 新增短期项目便签账本（`ttlHours` / `scope:"transient"`，自动过期不污染冻结 `USER.md`）、`mtime` 增量 FTS5 自动重建与按工作区隔离的 `qa.reviewed` 教训；`loader/index.js` 修复首轮记忆预热竞态不再永久冻结 `""` 空串，保护 Prompt KV Cache 前缀命中。
- **跨端多工作区闭环（`:8952` 多租户 Hub + `wb_mobile` 全面开放 + 实拍直达沙盘）**：`examples/parts/mobile-companion.mjs` 升级为多工作区共享 `:8952` 多租户网关（`HUB_KEY` 无缝移交、`GET /remote/ping` 暴露 `workspaceCount`），`wb_mobile` 对 `coordinator` / `worker` / `qa` 全开放并支持 `registerPreview`；新增 `POST /remote/mobile/artifact` 将手机实拍/截图直接送入同源原型沙盘并唤醒工单；`remote-commander` 补齐 `急单：xxx`（豁免峰谷限流）、`草稿：xxx`（直落蓝图草稿本）与 `GET /remote/state?sinceSeq=` 增量事件流，放开局域网 Webhook 并移除冗余拦路门禁。
- **真同源 `/preview` 沙盘 + 光标微漂移与双向能量脉冲 + 慢模型无限制通道**：`/preview` 原生支持 ES Modules、`localStorage`、`.mp4` `206` Range 流式拖动与 iframe 内虚拟光标落点；全息光标叠加 `Micro-drift` 微漂移与双向能量光束脉冲；`session-orchestrator` 默认 `maxConcurrentWorkers: 4`，`turnTimeoutMs` 与 `spawnTimeoutMs`（15s）解耦并打通 ACP `driver.stop()` 与全宿主多工作区空闲静默重启；`errand.ts` 抽象复用为通用 `fast-track.ts`。
- **架构与隐私门禁全绿**：16 个核心零件零横向引用、非测试源码 `≤ 350` 行、前端 ES5 纯净零 `setInterval(` 且 `≤ 335` 行（`34-role-chat.js ≤ 280` 行）、零个人隐私路径/IP 泄漏。

### 🧭 非监工式透明动作表盘 + 确定性终态回执 + 单槽位保留 Worktree 重拉

- **透明动作表盘（`SessionLiveActivity` + `session.activity` SSE）**：`core/session-activity.ts` 结合宿主 `getHostSessionTurnState` 与工具起止遥测实时投影 `/state.sessionActivity`，任务协作图与角色气泡顶部直显 **`🛠️ activeTool · elapsed`** 与 **`⏸️ 已停轮次·未交单`**（`idle_unsubmitted`），并在 [`docs/demo/index.html`](docs/demo/index.html) 同步上线演练；绝不设任意超时断头台误杀慢任务。
- **确定性终态回执（`wakeCoordinatorOnSessionFailure` + `checkWorkerUnsubmittedIdle`）**：Worker/QA 会话失败时通过 `wakeCoordinatorOnSessionFailure` 发射 `session.failed` 并真实队列唤醒主控；回合结束后 `turn-receipt.ts` 核对 4 项确定性事实（无活跃工具/运行中轮次、仍在 `in-progress`、无待裁决提问、非谷价暂停）后自动唤醒主控接管。
- **单槽位保留 Worktree 重拉（`POST /sessions/recycle` + `wb_orchestrator(recycle)` + `🔄 重拉工位`）**：支持从任务协作图、气泡窗、工单浮窗点 **「🔄 重拉工位」** 或调用 `wb_orchestrator(action="recycle")`，中止卡住会话同时完整保留隔离工作树与未提交代码，把 `git status`/`diff --stat` 摘要注入新会话续跑（禁止用于主控）。

### 📡 无线伴侣 `:8953` + UDP `:8954` 免防火墙主动发现与双向中继 + `:8952` 热重载端口平滑移交

- **免防火墙反向伴侣协议（[`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs) + `37-companion-pair.js`）**：新增 `POST /api/workbench-v2/remote/mobile/{discover,pair}`，支持 **UDP `:8954` 局域网广播发现**与输入 `<phone-ip>:8953` 一键直连配对，并通过 `/companion/{ping,pair,exec,outbox,inbox}` 与电脑主动双向中继，绕开 Windows 入站防火墙拦截，与原有 `:8952` 网关双模并存。
- **`:8952` 热重载端口平滑移交**：引入全局 `LOCK_KEY` 串行释放/接管 `:8952` 监听句柄，彻底消除 `wb_reload(hot)` 期间偶发的 `EADDRINUSE` 端口冲突。

### 🧭 核心哲学回归与零设卡体验

- **回归「小模型的脚手架，大模型的省事儿通道，不限死任何东西」**：内核收敛为 **16 个零耦合通用工程零件**、**4 大核心角色**（`coordinator`、`worker.dev`、`worker.research`、`qa.blackbox`）与 **3 条真底线**（防误杀人类审批、物理禁弹窗打扰人类、黑盒 QA 零放水）。
- **解放同源 `/preview` 原型沙盘**：`/preview` 仅拦截 `.env`、`.git`、`.workbench` 等敏感路径与目录穿越（`403`），移除强加的 `CSP: sandbox` 与 `postMessage` 探针注入，原生支持外链 CDN 与父页直读 DOM。
- **解放局域网 Webhook 与一行 `curl` 直调**：取消本地桥接与遥控写入路由的 `X-Workbench-*` 前置自定义 Header 门槛（保留回环 + 同源保护，本机命令行一行 `curl` 即可直接调 `/state` 与 `/tool`）；放开局域网/私网地址 Webhook（如本地机器人/内网推送网关）。

### 🧩 热插拔生态底座与官方 `mobile-companion.mjs` 无线伴侣零件

- **标准单文件热插拔伴侣零件 [`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs)**：从内核解耦无线伴侣能力，在「📱 手机遥控」点「🧩 一键装入无线移动伴侣扩展零件」或手动放入 `.workbench/parts/` / `~/.dsh/workbench-v2/parts/`，免改内核即刻热挂载 **`:8952` 局域网/热点无线网关**（`GET /remote/ping`、`POST /remote/mobile/{poll,result}`）、开放式 **`wb_mobile`** 工具与 **`skipQa: true` 的 `worker.errand`（外勤轻骑）角色**，可与 `ShellMind` 等移动伴侣端形成电脑↔手机双向闭环。
- **`dropin-parts` 热扩展与 `mcp-bridge.mjs` 动态发现**：热插拔零件长出的工具与 `RoleProvider.skipQa` 角色通过 `/state` 自动暴露给外部 MCP 客户端，无需硬编码清单。
- **架构精简清理**：正式移除 `candidate-<id>` 双内核共驻机制、`ticket.draft.field` 假打字动画以及内核冗余的 `lan-server.ts` / `mobile-hub.ts` / `dual-ledger.ts`。

### 🌙 实时谷价抓取与错峰省钱发车

- **实时抓取 DeepSeek 官方峰谷定价与当年法定节假日**：绝不在源码写死过期日历，支持「`仅新单等谷价`（+5s 防漂移缓冲）」与「`全守卫跨谷续跑`（峰前 `5m` 写 `ticket.md` 存档、`1m` 安全停机、下谷 `reuseFrom` 原槽续跑）」两档策略；仅拦分时计价 Worker，ACP 主控/QA 不受阻，看板支持「⚡ 急单」随时豁免。

### 💬 人类↔任意角色 & 跨角色双向主动对话

- **任务协作图 / 光标 / 工单点击即聊**：点击任务协作图角色节点（`🧭 主控编排`、`🛠️ Worker`、`🔍 黑盒 QA`）、在场战术光标或任务看板工单，即可打开 **`💬 双向对话`** 气泡窗，由新增端点 `POST/GET /api/workbench-v2/dialogue` 驱动，并在在线交互演示页 [`docs/demo/index.html`](docs/demo/index.html) 同步上线气泡对话预演。
- **`wb_sync` 跨角色主动唤醒与回复捕获**：支持 `@coordinator`、`@qa`、`@worker.<role>`、`@T-xxxx`、`@human`、`@all` 及 `ticketId`、`urgent`、`needDecision`、`options` 参数；空闲目标通过 `driver.send` 自动唤醒并回传 `dialogue.reply` 气泡，忙碌目标默认温和退避至 `<sync-pulse>`（`urgent: true` 立即 `steer` 插话）。
- **4 轮防乒乓熔断 + `needDecision` 裁决直推**：`DialogueRouter` 限制同对话对连续自动互醒 `≤ 4` 轮（超限自动交由主控/人类接管）；`wb_sync(needDecision: true)` 自动写入 `questions.json` 待裁决队列，`resolve_question` 拍板后自动将结论推回等待中的原工单 Worker。

### 🕸️ 多光标半圆扇形防叠编队

- **全息战术光标 2.0 防叠升级**：当多把战术光标同时停留在同一卡片或区域（间距 `< 28px`）时，由 `applyCursorFlocking` 自动按**半圆扇形防叠展开**，同时保留原始锚框边界与四角锁定动画。

### 🔧 宿主焊点与稳定性关键修复

- **修复 `toDshParameters` 数组参数强类型 Schema**：规范化 `type: "array"` 的 `items` 定义（缺失、`{}` 或非标准 `type: "json"` 统一转 `{ type: "string" }`，`object` 补齐 `additionalProperties: true`，嵌套数组递归规范化），避免宿主模型工具校验报错。
- **修复 `wb_reload(hot)` 自等待死锁**：`loader/bootloader.js` 对 `wb_reload` 免计入 `inFlight` 并发计数，彻底消除 `wb_reload(hot)` 调用 `swapTo() -> drainInFlight()` 时等自己退出的死锁。
- **修复 `scripts/silent-restart.ps1` 关闭顺序**：桌面端静默重启时先关闭外层 Electron 根壳再结束子进程，防止 Electron 误弹 `utility process` 崩溃报错框。

### 🌌 右侧不遮挡灵动停靠坞与 3 层多代理任务协作图

- **右侧不遮挡灵动停靠坞（Right-Side Studio Dock）**：多个工作台面板打开时自动合流进右侧边栏标签页（`🏔 沙盘` / `📐 蓝图` / `📋 看板` / `⚡ 动态`），切换标签保持后台 iframe 与输入草稿不丢失，且绝不遮挡左侧主对话流；支持 `⊟` 上下双栏同屏、`⇥` 贴边收起为 `38px` 指示窄条、`⧉` 或拖拽标题栏拆出独立浮窗与一键归位；窄栏看板自动折叠空列并全宽展示在场工单，修复蓝图章节长标题折行重叠问题。
- **3 层多代理协作可视化（1:1 任务协作图 + 跨面板神经光束 + 全息战术光标 2.0）**：「实时事件流」内置 1:1 像素级自适应 **「🕸️ 任务协作图」**（实时映射人类/远控、主控编排、开发执行、研究分析、黑盒 QA 与沙盘合入流向，支持 `✨ 演练流转` 零 Token 走位预演与看板迷你协作条）；跨蓝图节点与看板工单绘制动态贝塞尔神经关联光束与脉冲粒子；在场光标升级为四角战术锁定框、卡片右下角避让锚点（不挡标题）与律动铭牌。
- **Electron CSP 安全 `0.1s` 免重启热换芯**：前端热更器在宿主启用严格 CSP（禁用 `eval`）时自动回退至同源 `<script src>` 加载，确保纯前端/内核热更新无需重启 DSH。

### ♻️ 主控转生与无人值守远程自动开局

- **一键「♻️ 主控转生」与上下文无损接棒**：对话撑长变慢时，可在工作台设置页点 **「♻️ 主控转生」**、在手机遥控/对话里发 **「主控转生」**（或跑 `node scripts/wb.mjs reincarnate`），工作台会自动拉起一个全新干净的主控会话，并自动注入磁盘里的 `blueprint.json`、工单队列与记忆摘要。
- **远程无主控自动拉起 + 桌面端自动跟跳**：对着尚未绑定过主控的新工程发远程需求时，系统不再干瞪眼报错，而是自动用配置好的主控模型在 DSH 内拉起主控会话并转达需求；桌面端浮层收到 `coordinator.reincarnated` 后自动切入新对话并刷新台面。

### 🛡️ 外部 ACP 主控对齐与减法红线加固

- **ACP 首轮注入与原生主控完全对齐**：接入工作台目录的 ACP 会话在第一轮对话时，会一次性收到与原生 DeepSeek 主控相同的角色纪律、工作台能力路标与 `wb_vault` 冻结启动记忆，后续轮次保持前缀不变（不伤缓存）。
- **主控新增「减法自检」硬规则**：内置主控角色规则补充要求——拆单前先读 `wb_plan(overview)` 对照总纲红线做减法自检，能复用现有底座绝不另造新零件。
- **已绑定 ACP 主控命令行闸门**：主控在工作台内执行非读源码/非 `wb_*` 的本机命令时改为默认需要人类审批确认（无人或策略禁止弹窗时按红线拦截），统一引导走 `wb_ticket` 派给执行代理。

---

## v0.2.1（2026-12-07）

> **升级提示**：本次更新改动了启动保护壳（`loader/*`），更新后**重启一次 DSH** 即可生效。

### ✨ 新增与体验升级

- **角色模型告别手填，全部改成按渠道分组的下拉框**：
  - 在「设置 → 工作台 → 角色模型分工」中，直接勾选本机已就绪的 DSH 原生渠道与 ACP 外部模型，成对保存渠道与模型 ID，不再需要记代号或担心填错。
  - 同时补齐了科研分析代理（`worker.research`）和角色工坊新建的自定义角色下拉配置；已下线或暂未检测到的历史配置会自动标出 `⚠` 提示而不是悄悄清空。
- **不写死厂商名单的 AI 装机模型引导**：
  - 鉴于各家 CLI 工具和模型迭代极快，工作台不在源码里硬编码死名单，而是在设置页加入一键 **「📋 复制 AI 检索引导词」**，并在内置活说明书（`wb_bridge(action="manual")`）新增第 6 节《装机模型引导》——装好插件后直接让当前对话的 AI 帮你扫描本机可用 ACP 客户端和 API Key 环境变量名（绝不泄露密钥明文），自动刷新生成下拉选项并建议主控/施工/质检分工。
- **第三方单文件插件可直接在桌面长出独立面板**：
  - 新增轻薄插件面板画布，外置单文件零件注册的面板可以直接通过沙箱内嵌页或纯文本视图展示交互界面。

### 🛡️ 稳健性与防呆修复

- **模型选错/过期不卡死工单**：派单拉起代理切换模型失败时，工作台会自动记一条警告并优雅回退到当前默认模型继续干活，不会把整张工单卡死。
- **Git 工作树在旧版 Git for Windows 上更安全**：在移除工作树前先安全解除目录链接/联接点，避免旧版 Git（如 2.40.1）误删链接目标目录里的文件。
- **无 Git 仓库的影子沙盒并发冲突防护**：合入前做基线三方对比，发现主目录已被人工改过时原子中止并提醒冲突，绝不悄悄覆盖你的改动；同时保护 `.workbench/` 状态目录不被误删。
- **多开工程防串线与防错序刷新**：同一浏览器里同时切工程、热重连 SSE 时，自动丢弃过期乱序快照、清掉失效面板与遗留选中状态，不再出现跨工程状态串台。
- **中文输入法与手机遥控体验加固**：蓝图批注、悬浮小窗和看板在中文拼音选词按 `Enter` 时不再误提交；手机遥控页面断网发愿望会保留草稿并给出清晰重试提示；派单加 `dependsOn` 前置依赖前先整单校验，不留半截脏目录；角色工坊父类下拉实时同步自定义角色。
- **新手零构建开箱即用**：仓库直接随附稳定预编译内核，克隆下来即可执行 `dsh plugin add` 挂载使用。

---

## v0.2.0（2026-12-07）

### 🎉 `dsh-exoskeleton`（DSH 外骨骼工作台）首次开源发布

- 正式确立 **`dsh-exoskeleton`（DSH 外骨骼工作台 · `DSH-Exo`）** 品牌与开源发布规范（仓库内保留 `dsh-workbench-v2` 包名与路径完全兼容）。
- 完整发布 **极薄底板 + 16 个零横向耦合独立零件**：
  - `worktree-isolation`（多路隔离沙盒与先验后合）、`python-runtime`（跨轮持久 Python 解释器 + 看图）、`knowledge-vault`（纯文本知识库 + FTS5 全文检索）、`temporal-pulse`（零空转跨代理增量同步脉冲）；
  - `role-confinement`（四位一体角色分工与物理能力封闭）、`blueprint-board`（原型沙盘 / 活蓝图 / 四列看板分离）、`blackbox-qa`（防替身黑盒 QA 验收出口）、`session-orchestrator`（并发槽位复用与无人值守唤醒）；
  - `dropin-parts`（单文件 JS/Python 零编译热收录）、`execution-guard`（进程误杀审批红线与黑盒源码防火墙）、`overlay-drawer` & `virtual-cursors`（右下角胶囊抽屉、毛玻璃浮窗与真在场虚拟光标）；
  - `external-router`（通用 ACP stdio 免海外 API 路由槽）、`client-bridge`（15 行受管门铃跨端接入与活说明书）、`host-reloader`（热更不断链与 Windows 双空闲静默自启）、`remote-commander`（手机通用遥控插座与免插件网页界面）。
- 提供全量脱敏脚本 `scripts/curate-showcase.mjs`、宿主 7 大焊点体检工具 `scripts/wb.mjs doctor` 与中英双语文档。
