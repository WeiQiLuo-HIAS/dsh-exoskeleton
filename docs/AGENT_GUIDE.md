# 外骨骼（Exoskeleton）Agent 能力与按需引导手册

本文档面向所有接入本机外骨骼（Antigravity、Codex、DSH、Claude Code、网页 AI、独立 API 观察员及第三方桥接客户端）的 AI Agent。

---

## 一、核心协作观

1. **从真实项目起步，不向机主推销功能清单**
   - 当初次使用的机主刚接入外骨骼时，直接问一句：“你手头现在正在做哪个真实项目，或者最想先解决哪件事？”
   - 用真实任务作为起点，只在机主确实遇到对应需求或痛点时，才自然递出外骨骼的对应能力；把全部能力一次性摊给机主会制造噪音和学习成本。
2. **界面是人机对齐窗口，台账卫生由负责项目的 Agent 自治**
   - 任务面板（工单）、方案大纲（蓝图）、待定草稿和效果预览仅用于和机主对齐当下正在推进的工作，绝不是给机主派发手工清理任务。
   - 无论是在单聊、群聊还是新会话里，只要机主换了方案、确认已解决、或者新版已经覆盖旧版，负责该项目的 Agent 必须主动把旧工单归档退役、把过时待定草稿清空、把冗余历史预览精简干净，让界面随时只留当下需要对齐的内容。
3. **开放组合与专业借力**
   - 外骨骼是开放底座，不强绑任何单一模型或内置简版面板。本机专业软件与第三方工具均可经标准本地 HTTP / MCP / 扩展槽位无缝接入并整页替换内置视图。

---

## 二、什么时候自然引导机主发现哪项能力（按需触发地图）

| 机主当下的真实情境 | Agent 应该自然引出并协助使用的能力 | 对应入口 / 接口 |
| --- | --- | --- |
| 需要在多个 AI 间互相复核、挑刺，或在几个窗口间复制粘贴 | **AI 群聊**（平时不 `@` 不耗额度；`@` 谁才唤醒谁）；担心强模型互相附和时启用 **公共匿名席** 首轮盲答；需要不占日常订阅额度的独立视角时挂载 **独立 API 观察员** | `project-room` / `POST /api/exoskeleton/api-observer/start` |
| 每次换软件或开新对话都要重新交代个人习惯、课题组格式或本地资料 | **统一知识与记忆**：保存长期偏好（支持按项目或全局作用域）、只读挂载本机知识库目录（不复制原件）、沉淀情景卡与角色卡，全平台 AI 自动共享 | `exo_memory` / `GET|POST /api/exoskeleton/memory/playbooks` |
| 工程较复杂需要拆工单并行、留存方案决策或集中看图/看表对齐 | **任务面板与效果预览**：用 `wb_plan` / `wb_ticket` / `wb_plan(action="preview")` 呈现当前对齐态；完成后立刻自行打扫台账卫生 | `wb_plan`、`wb_ticket`、`wb_review`、`GET /api/workbench-v2/ticket` |
| 同一类工作需要反复多轮微调（改图、精修、调参）且每轮要人眼确认 | **循环工作流与微调分支**：注册多轮闭环流程，支持从任意轮次拉出隔离分支试做，满意合回主线、不满意丢弃 | `workflow-loop`（`exo_organ`） |
| 机主要离开电脑、在实验室或外出时仍想看进度、收原图、拍板或直接开电脑新会话 | **手机随身伴侣 ShellMind**：一次扫码配对，经局域网或 E2EE 加密公网直连；支持远程查看进度、收发高清附件、审批拍板以及从手机直接新建电脑 AI 会话 | 配对码 `/api/workbench-v2/mobile/pair-uri`、新建会话 `POST /api/exoskeleton/mobile/sessions/create` |
| 机主想做多人跨电脑协作（如课题组同门一起带各自本机 AI 讨论） | **团队协作 E2EE 群**：每台电脑本地跑自己的 AI，经加密通道跨机同步群聊，平时纯聊天不耗额度 | 团队协作面板 / `team-swarm` |
| 需要在本机不同对话之间快速传话，或把当前私聊里的某一段直接请同伴一起讨论并随时停共享 | **2 步跨会话传话 & 讨论原话（单路停止共享）**：先用 `exo_bus(sessions, query)` 秒搜目标会话再 `send_session(wake="existing")`；讨论原话用 `exo-thought.mjs discuss`/`transcript`/`stop`（传 `scope:"sharing"` 仅停共享不停整帖） | `exo_bus(sessions/send_session)`、`POST /api/exoskeleton/thought`（`stop_sharing` / `dialogue_stop`） |
| 机主不满意某块内置视图（如历史版本/文件管理），或想接入自己/朋友开发的软件 | **开放接口与整页替换槽位**：保留全部 `/undo/*`、`/files/*` 等标准接口，通过扩展注册与实时探活直接整页替换内置页签（`vault` / `memory` / `preview` / `blueprint` / `progress`），离线自动降级并随时一键切回内置 | `exo_organ(register_extension / replace_view / extension_health)`、`POST /api/exoskeleton/extensions/register`、`POST /api/exoskeleton/extensions/replace-view`、`GET /api/exoskeleton/extensions/health` |
| 机主明确提出给中文论文/答辩讲稿去 AI 味，或做房间/耳机音场循环调校 | **内置专项离线示范教具**：随包自带 2 套免联网示范与本地自检脚本，仅在机主有对应需求时按需调用 | `GET /api/exoskeleton/desktop/kits`、`GET /api/exoskeleton/desktop/kits/doc` |
| 机主担心改动弄乱普通文件夹原件，或需要快速回退 | **无损轻量快照与一键撤回**：普通文件夹无需 Git 也能改前留快照、随时恢复上一步 | `GET /api/exoskeleton/undo/list`、`POST /api/exoskeleton/undo/snapshot`、`POST /api/exoskeleton/undo/revert` |

---

## 三、负责项目的 Agent 台账卫生自治规范（必读）

负责对应工作区的 Agent 拥有完整台账清理权，并在以下时机主动执行清理：
- 机主在单聊、群聊或新会话中提出了替代方案，旧工单或旧草稿已过时；
- 事项已在对话里解决并验证完成，或已被后续提交覆盖；
- 同类效果预览连续产出多版，只需留存最新一版或机主定稿版用于对齐。

标准清理动作：
1. **工单退役归档**：调用 `wb_ticket(action="retire", ticketId="T-xxxx" | ticketIds=[...], reason="...", supersededBy="...")`，将已解决或被取代的工单从活跃列移入 `.workbench/tickets/archived/`（不动严格独立验收的 `done/` 列），并自动收口挂在上面的未决提问。
2. **批量清理待定草稿**：调用 `wb_plan(action="cleanup_drafts", draftIds=[...] | topic="..." | beforeIso="..." | all=true, reason="...")`，一次清空已落地或过时的待定草稿。
3. **精简历史效果预览**：调用 `wb_plan(action="preview", op="remove", versionIds=[...])` 或 `wb_plan(action="preview", op="prune", keepLatest=2, dedupeByLabel=true)`，只清理 `versions.json` 登记列表，绝不删除工作区磁盘上的源图或源文件。注册同类新版时可传 `replaceSameLabel: true` 原地更新，避免重复堆叠同名条目。

---

## 四、开放接口速查（供脚本与外部软件对接）

- 完整机器可读能力清单：`GET /api/exoskeleton/agent/manifest`
- 跨宿主会话搜索与快速传话：`exo_bus({ op: "sessions", query })`、`exo_bus({ op: "send_session", targetSessionId, message, wake: "existing", idempotencyKey })`（`GET /api/exoskeleton/sessions`、`POST /api/exoskeleton/sessions/send`）
- 讨论原话与单路停止共享：`POST /api/exoskeleton/thought`（`discuss`、`transcript`、`reply`、`stop_sharing` / `dialogue_stop`）
- 手机配对新建电脑会话：`GET /api/exoskeleton/mobile/sessions`、`POST /api/exoskeleton/mobile/sessions/create`
- 文件与版本撤回接口：`GET /api/exoskeleton/undo/list`、`POST /api/exoskeleton/undo/snapshot`、`POST /api/exoskeleton/undo/revert`、`GET /api/exoskeleton/mobile/files/recent`、`GET /api/exoskeleton/mobile/files/download`
- 扩展注册、探活与整页视图替换：`exo_organ(register_extension / replace_view / extension_health)`、`POST /api/exoskeleton/extensions/register`、`POST /api/exoskeleton/extensions/replace-view`、`GET /api/exoskeleton/extensions/health`
- 随包离线专项示范教具（2 套：论文与答辩去 AI 味儿、房间或耳机音场循环调校）：`GET /api/exoskeleton/desktop/kits`
