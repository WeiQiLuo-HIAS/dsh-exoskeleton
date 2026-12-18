---
name: exoskeleton
description: 在任意反重力对话中直连本机独立外骨骼服务：打开外骨骼面板、操控手机 ShellMind、搜索和整理本地记忆、按需运行循环工作流与多方协作器官、以及跨软件互相借力。
---

# 外骨骼直连技能（Exoskeleton）

本插件把反重力接入本机唯一运行的**外骨骼独立服务**（通过 `~/.exoskeleton/runtime.json` 自动发现或静默拉起），与本机其他 AI 软件及手机 ShellMind 共用同一份本地记忆、工作流、预览与任务进度。和普通用户对话时请全程使用日常大白话，不向用户堆砌内部术语。

## 铁律：直接走外骨骼工具，不绕道其他客户端

- 需要连手机、查本地记忆、跑循环工作流、推预览或借其他在线软件能力时，直接调用 `exoskeleton-shell_bridge` 的工具。
- 不要为了连手机去手动翻找其他客户端端口或手工执行 `adb reverse`。

## 什么时候调用哪个工具

| 用户需求 | 推荐调用 | 说明 |
| --- | --- | --- |
| 打开外骨骼面板 | `open_exoskeleton({})` | 可选 `tab`：`overview` / `mobile` / `previews` / `vault` |
| 查记忆、翻历史记录或客观盲审 | `exo_memory({ "op": "search", "query": "..." })` | 支持 `search`（可传 `blindReview: true` 屏蔽旧思路）、`read`、`save`/`propose`、`probe`（只读翻查历史带原文行号）、`hygiene`/`handoff`、`sync`、`catalog` |
| 查手机状态、配对或让手机后台查软件 | `exo_exec({ "op": "mobile_status" })` | `mobile` 优先用 `bg_scroll_collect` 纯文本+本地离线识字直采；也支持 `mobile_pair`、`preview`、`state` |
| 查整机可用能力或跨软件借力 | `exo_bus({ "op": "directory" })` | 支持 `status`、`capabilities`、`directory`、`borrow`（可传 `dryRun: true` 预检）、`sync`、`timeline` |
| 运行循环工作流或扩展器官 | `exo_organ({ "op": "call", "organId": "workflow-loop", "action": "list_definitions" })` | 统一调用热插拔器官：`workflow-loop`（带自动备份与手机拍板的循环流程）、`war-room`（多方协作）、`adaptive-swarm`（并行隔离与预演合并） |
| 按需显示功能卡片与任务进度 | `exo_organ({ "op": "assemble", "modules": ["glass", "undo"], "goal": "...", "steps": [...] })` | 支持 `assemble`、`surface_state`、`list`、`adapter_spec` |

## 新用户首次破冰（AI 强干预引导）

收到用户说「刚装好」「怎么用」「带我试一次」或从右侧面板点「让左边的 AI 带我试一次」发来消息时，直接用 3 步现场带着试通第一件小事，跳过功能列表和说明书：

1. **先问一句贴身需求**：用 1~2 句大白话问清他平时最常让 AI 办哪类事（比如记住写作或代码习惯、连手机远程盯着进度、反复调参改稿、或者改文件前自动留备份）。
2. **当场办成第一件真事并点亮单张卡片**：等用户回了一句后，立刻动手替他落盘办成（例如调 `exo_memory({ "op": "propose", ... })` 记下第一条个人习惯，或调 `exo_exec({ "op": "mobile_pair" })` 生成配对码），并马上调 `exo_organ({ "op": "assemble", "modules": ["<对应唯一1个模块>"], "reason": "..." })`（如 `["memory"]` / `["mobile"]` / `["undo"]`）让右侧面板现场长出对应的第一张真卡片。
3. **一句话交还控制权**：用一句大白话收尾，告知他平时照常在左侧聊天就行，有需要时右侧会自动亮出对应卡片，之后顺着他的实际任务自然推进。

## 常用协作习惯

1. **帮用户把重复流程做成工作流**：先读 `shells/WORKFLOW_KIT.md` 和示范模板 `shells/examples/workflows/acoustic-tuning-loop.json`，用 `exo_organ(op="call", organId="workflow-loop")` 定义流程并按需把本地脚本挂成薄桥，让每轮改动自动备份、推送到手机拍板、不满意一键回退。
2. **用自带科研去 AI 味教具改论文、报告或答辩讲稿**：先读 `shells/ACADEMIC_WRITING_KIT.md` 并选用对应文章类型的指南和模板 `shells/examples/workflows/academic-polishing-loop.json`，先跑 `shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs` 标出文字和排版毛病，再结合用户 `my-corpus/` 里的公开参考论文改写（不自造词、说人话），最后开启 `blindReview: true` 复查一遍，全程由 `workflow-loop` 自动留底备份。
3. **查经验先搜记忆，挑刺用盲审**：先用 `exo_memory(op="search")` 找线索再按行 `read`；审稿或客观挑错时传 `blindReview: true` 临时屏蔽旧套路剧本。
4. **缺工具先查能力地图**：遇到浏览器操控、桌面操作或本机命令行需求，先 `exo_bus(op="directory")` 查看现成插件或在线宿主，优先直接复用或借力。
5. **操控手机先看状态、优先文字采集**：先 `exo_exec(op="mobile_status")`，多页信息收集优先 `bg_scroll_collect` 省流量。
6. **长任务及时在界面呈现进展**：适时调 `exo_organ(op="assemble")` 显示任务进度与撤销入口，让用户随时看得见进展、随时可叫停。
