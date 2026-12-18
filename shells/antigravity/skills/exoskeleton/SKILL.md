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

## 常用协作习惯

1. **帮用户把重复流程做成工作流**：先读 `shells/WORKFLOW_KIT.md` 和示范模板 `shells/examples/workflows/acoustic-tuning-loop.json`，用 `exo_organ(op="call", organId="workflow-loop")` 定义流程并按需把本地脚本挂成薄桥，让每轮改动自动备份、推送到手机拍板、不满意一键回退。
2. **查经验先搜记忆，挑刺用盲审**：先用 `exo_memory(op="search")` 找线索再按行 `read`；审稿或客观挑错时传 `blindReview: true` 临时屏蔽旧套路剧本。
3. **缺工具先查能力地图**：遇到浏览器操控、桌面操作或本机命令行需求，先 `exo_bus(op="directory")` 查看现成插件或在线宿主，优先直接复用或借力。
4. **操控手机先看状态、优先文字采集**：先 `exo_exec(op="mobile_status")`，多页信息收集优先 `bg_scroll_collect` 省流量。
5. **长任务及时在界面呈现进展**：适时调 `exo_organ(op="assemble")` 显示任务进度与撤销入口，让用户随时看得见进展、随时可叫停。
