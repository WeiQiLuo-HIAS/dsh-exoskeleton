---
name: exoskeleton
description: 在任意反重力对话中直连本机独立外骨骼中枢：一键打开右侧外骨骼面板、直控手机 ShellMind 后台副屏、查询本地三轨资料库、展示预览成品与查看已挂零件。
---

# 外骨骼直连技能（Exoskeleton）

本插件把反重力直接接入本机唯一运行的**外骨骼独立中枢**（通过 `~/.exoskeleton/runtime.json` 自动发现或按需静默拉起）。你与 DSH、浏览器控制台共享同一台已配对手机、同一套本地资料库和同一份预览/任务状态。

## 铁律：严禁绕道 DSH 或手搓 `adb reverse`

- 需要操作手机、查询手机状态、生成配对码、读本地资料库或推预览成品时，**直接调用下方 `exoskeleton-shell_bridge` 的 MCP 工具**。
- **严禁**再去探测或翻找 DSH 端口、启动 DSH 客户端，也**严禁**为了连手机去手动执行 `adb reverse`（手工隧道会污染手机局域网配对配置）。

## 什么时候调用哪个工具

| 需求场景 | 调用工具与推荐参数 | 说明 |
| --- | --- | --- |
| 打开/刷新右侧外骨骼面板 | `open_exoskeleton({})` 或 `open_exoskeleton({ "tab": "mobile" })` | 支持零参 `{}`；可选 `tab`：`overview` / `mobile` / `previews` / `vault` |
| 查看手机是否在线、已存配方、连接地址 | `exo_exec({ "op": "mobile_status" })` | 首次调用若伴侣零件未激活会自动静默挂载 |
| 生成 6 位手机配对码或处理配对请求 | `exo_exec({ "op": "mobile_pair" })` | 默认生成 6 位配对码；也支持 `pairAction: "list" \| "approve" \| "reject" \| "ticket"` |
| 直接操控手机 ShellMind 后台副屏 | `exo_exec({ "op": "mobile", "mobileOp": "bg_scroll_collect", "app": "应用名", "maxPages": 3 })` | 优先用文字直采 `bg_scroll_collect`（零截图省流量）；也支持 `bg_open`、`bg_search`、`bg_snapshot`、`bg_act_batch`、`bg_close`、`bg_catalog`、`bg_handoff_human`、`bg_recipe`、`delegate_errand` |
| 查看/注册/切换/验收预览成品 | `exo_exec({ "op": "preview", "previewOp": "list" })` | 支持 `list` / `register` / `switch` / `approve`，把网页、多图、文档或表格推到预览区 |
| 查看中枢精简状态（看板/工作区/手机/宿主） | `exo_exec({ "op": "state" })` | 一次性读取核心台面状态 |
| 搜索、通读或沉淀我的记忆 | `exo_memory({ "op": "search", "query": "关键词" })` | 直连本机无向量三轨搜索（FTS5 + 目录树 + 概念图 PPR），支持 `catalog`、`search`、`read`、`save`（沉淀或发起提案） |
| 查看中枢运行状态、已接入宿主或发跨端同步消息 | `exo_bus({ "op": "status" })` | 支持 `status`、`capabilities`、`sync`、`timeline` |
| 查看当前已挂载零件、自适配契约或按需显示功能面板 | `exo_organ({ "op": "assemble", "modules": ["glass", "undo"], "goal": "...", "steps": [...] })` | 支持 `assemble`、`surface_state`、`list` 与 `adapter_spec` |

## 推荐协作流程

1. **操控手机前先看状态，优先纯文本采集**：不确定手机是否在线时，先调一次 `exo_exec({ "op": "mobile_status" })`。查列表/价格/订单优先用 `bg_scroll_collect` 拿去重纯文本，不必反复拉整张截图。
2. **手机 4G 远程双向回呼（零服务器模式）**：若局域网/USB 手机离线，而用户正通过手机远程网页通道与你对话且需要查口袋里手机的数据，在回复末尾附一行 `[[EXO_MOBILE_CALL:{"id":"req-1","op":"bg_scroll_collect","app":"...","maxPages":3}]]`（仅限只读/速记白名单：`bg_scroll_collect`、`pocket_list`、`pocket_add`、`memory_list`、`status`），等待手机端自动回传 `[[EXO_MOBILE_RESULT:{...}]]` 后继续。
3. **查经验/规范先查我的记忆**：需要参考用户自己的资料卡或过往沉淀时，先 `exo_memory({ "op": "catalog" })` 或 `exo_memory({ "op": "search", "query": "..." })`，命中后再用 `exo_memory({ "op": "read", "mountId": "...", "path": "..." })` 整篇通读。
4. **有成品就推预览**：生成可视化网页、图集或报告后，用 `exo_exec({ "op": "preview", "previewOp": "register", "filePath": "...", "label": "..." })` 登记，再调 `open_exoskeleton({ "tab": "previews" })` 让用户在右侧边栏直接打开验收。
5. **按需显示功能面板与任务进度**：当判断用户当前对话需要直观看到任务进度、连接手机、我的记忆、预览或撤销修改时，直接调用 `exo_organ({ op: "assemble", modules: [...], reason: "...", goal: "...", steps: [...] })` 为用户在桌面指挥面、反重力侧栏与 DSH 侧栏实时显示对应功能；需要查询当前面板状态时调用 `exo_organ({ op: "surface_state" })`。
