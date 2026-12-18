# 自定义循环工作流指南（`WORKFLOW_KIT.md`）

## 1. 给普通人的一句话用法

碰到「测一次数据 -> 让 AI 改一次配置 -> 自己试听或试用 -> 满意就收工、调歪了随时退回」这类反复微调的事情（比如房间或耳机音场调音、实验参数摸索、图表排版打磨、程序性能调优），不用自己记步骤，把这一页和示范模板直接发给你电脑里正在用的桌面/命令行 AI，然后说一句：

> **“照这份说明，把我的这个反复调优流程做成外骨骼循环工作流：先帮我生成模板存好，需要调用我电脑里的软件的话顺手连上，先试跑一轮自动备份、发到手机确认和退回上一版给我看。”**

分析和出主意继续交给任意电脑 AI 完成，外骨骼的「循环工作流」只帮你把最容易乱套的 4 件事管住：

1. **流程存成可分享的小文件，试跑过程不弄乱日常记忆**：你的流程模板和每轮试跑记录分开保存，模板发给朋友就能直接复用；自带最大轮次上限和全局一键急停保护，防止跑偏。
2. **改文件前自动留底，随时一字不差退回任意一轮**：每轮动手前后，系统自动给目标配置文件留完整原样备份；哪怕调了十几轮，说一句“退回第 1 轮”或“退回上一轮”，电脑里的文件立刻恢复原样。
3. **手机电脑都能直接拍板**：每轮改完，系统把前后数据变化整理成一张确认卡，推送到统一的「待你拍板」列表；你在手机 ShellMind、独立控制台或电脑侧栏面板里点一下按钮、顺手留一句听感或修改意见，就能决定继续微调、退回指定轮次还是满意结束。
4. **调满意了自动记成长期经验**：收尾时一键把最终确认的好参数和结论存入你的本机长期记忆，以后换别的 AI 软件也能直接查出来复用。

---

## 2. 给 AI 的完整调用契约与精确参数

### 2.1 两种调用方式（字段差异说明）

- **通过 MCP 工具 `exo_organ` 调用**（需带 `"op": "call"`）：
  ```json
  {
    "op": "call",
    "organId": "workflow-loop",
    "action": "<动作名>",
    "args": { }
  }
  ```
- **直接通过本机回环 HTTP 调用**（`POST <origin>/api/exoskeleton/organ/call`，**不带 `op`**，`origin` 读自 `~/.exoskeleton/runtime.json`）：
  ```json
  {
    "organId": "workflow-loop",
    "action": "<动作名>",
    "args": { }
  }
  ```

流程模板保存位置：`~/.exoskeleton/cortex/workflows/<id>.json`（自动 Git 提交）；运行记录与文件原样快照保存位置：`~/.exoskeleton/tape/workflows/<runId>.json` 及 `<runId>.snapshots/`；满意结论写入 `~/.exoskeleton/cortex/domains/<domain>.md`。

### 2.2 全动作精确入参示例

| 动作（`action`） | 必填与常用 `args` 示例 | 说明 |
| :--- | :--- | :--- |
| `define` | `{"definition": {"id": "acoustic-tuning-loop", "title": "音场循环调校", "domain": "acoustics", "maxRounds": 8, "targetFiles": ["eq-profile.txt"], "steps": [...]}}` | 保存或更新模板（也支持直接展平字段，不套 `definition`）。`targetFiles` 必须为工作区内相对路径，越界与符号链接逃逸会被拒绝。 |
| `list_definitions` | `{}` | 列出全部已保存模板。 |
| `start` | `{"workflowId": "acoustic-tuning-loop", "workspaceDir": "/abs/path/to/folder", "targetFiles": ["eq-profile.txt"], "goal": "削平低频驻波"}` | `workspaceDir` 指定 `targetFiles` 所在的根目录（不传默认当前活动工作区）。启动瞬间自动给 `targetFiles` 拍下 `round-0` 原始底稿备份，返回 `run.runId`。 |
| `run_round` | `{"runId": "wf-...", "stepArgs": {"apply_eq": {"filters": [...]}}, "skipBorrow": false, "metrics": {"peakDeviationDb": 3.4}, "summary": "压低 63Hz 峰值 3dB", "requestHumanGate": true}` | 推进一轮：检查急停与轮次上限 -> 拍 `pre-round-N` 快照 -> 执行 `borrow` 步骤（将 `stepArgs[step.id]` 合并传给对应工具） -> 拍 `round-N` 快照 -> 计算与上一轮指标差值与停滞检测；传 `requestHumanGate: true` 可一步推送拍板卡。 |
| `request_human_gate` | `{"runId": "wf-...", "question": "第 1 轮完成，请试听拍板", "summary": "63Hz -3dB，峰值偏差降至 3.4dB", "options": ["满意结束", "继续微调下一轮", "回退上一轮"]}` | 单独向手机与桌面统一「待你拍板」队列推送确认卡。 |
| `submit_human_feedback` | `{"runId": "wf-...", "decision": "continue", "feedback": "人声清晰了，低音还略闷"}` 或 `{"runId": "wf-...", "decision": "rollback", "rollbackToRound": 1, "feedback": "第 2 轮刺耳，退回第 1 轮"}` | `decision` 支持 `approve_finish`（满意结束）、`continue`（继续微调）或 `rollback`（立即还原文件，`rollbackToRound` 或 `toRound` 均支持填轮次号或 `"best"`）。 |
| `rollback` | `{"runId": "wf-...", "toRound": 1, "reason": "恢复第 1 轮最佳版本"}` | 直接将 `targetFiles` 原样还原到 `round-0`（改前原版）、任意历史轮次或 `"best"`（省略默认上一轮）。 |
| `conclude` | `{"runId": "wf-...", "title": "书房音箱最终 EQ 方案", "conclusion": "63Hz -3dB Q=4.0 听感最均衡", "metrics": {"peakDeviationDb": 1.6}, "bestParams": {"filters": [...]}}` | 仅将最终确认的正面参数与结论写入 `cortex/domains/<domain>.md` 并完结运行。 |
| `status` / `list_runs` | `{"runId": "wf-..."}` 或 `{}` | 查询指定运行每轮指标、最佳轮次与快照状态，或列出全部运行记录。 |
| `stop_all` | `{"reason": "用户触发急停"}` | 响应全局一键急停，立刻将全部运行中任务置为 `halted`。 |

---

## 3. 两种典型运行方式（自动借力 vs 纯手动/半自动）

### 方式 A：接入了本机自动化工具（如测频脚本、命令行调音工具）
1. 照 [`shells/examples/borrow-bridge-template.mjs`](examples/borrow-bridge-template.mjs) 给本机脚本起一个纯回环 RPC 薄桥并声明 `capability`（详见 [`shells/ECOSYSTEM_REUSE_KIT.md`](ECOSYSTEM_REUSE_KIT.md)）。
2. 调 `define` 存模板、`start` 指定 `workspaceDir` 并自动留好 `round-0` 初始备份。
3. 每轮由 AI 先根据上一轮实测指标与听感算出新参数，**不要先手动改文件**，而是把新参数放进 `stepArgs[stepId]` 调用 `run_round`——器官会先拍 `pre-round-N` 快照、再经总线让本机工具改文件与测频、最后拍 `round-N` 快照并推拍板卡。

### 方式 B：没有本机自动化脚本（例如手动改 Equalizer APO、手机/网页软件调音）
完全不需要硬写空壳脚本，照样能用全套备份、手机拍板和回滚：
1. 定义流程时 `steps` 可以只写 `analyze` 和 `human_gate`（或者套用完整模板，在调用 `run_round` 时传 `"skipBorrow": true`）。
2. 先调 `start` 指定配置文件所在文件夹 `workspaceDir`，器官会先拍好 `round-0`（改动前原始备份）。
3. 每轮先由 AI 或用户把新参数改写进目标配置文件（如 `eq-profile.txt`），并把人工测得或看到的数据填入 `metrics`，再调用 `run_round({ runId, skipBorrow: true, metrics, summary, requestHumanGate: true })`——器官会把刚改好的版本拍成 `round-N` 快照、自动算好与上一轮的差值并推送确认卡；哪轮调歪了调 `rollback`（如 `toRound: 0` 或 `toRound: 1`）立刻恢复原样。

---

## 4. 公开示范模板说明

随仓附带两份开箱即用的公开示范模板：

1. **房间或耳机音场与 EQ 循环调校**：[`shells/examples/workflows/acoustic-tuning-loop.json`](examples/workflows/acoustic-tuning-loop.json)
   - 支持自动调用本机测频工具（`audio.measure_room`）与 EQ 配置工具（`audio.apply_eq`），也可在 `run_round` 时传 `skipBorrow: true` 切换为半自动/手动模式，不绑定任何商业软件或设备品牌；
   - 自动给工作区里的 `eq-profile.txt` 保留第 0 轮原版和每一轮完整原样备份，哪轮听着不对随时秒退回上一版或任意历史轮；
   - 试听满意后一键把最终频响指标和参量均衡设置存入 `cortex/domains/acoustics.md`。
2. **科研论文、报告与答辩讲稿去 AI 味改稿流程**：[`shells/examples/workflows/academic-polishing-loop.json`](examples/workflows/academic-polishing-loop.json)（完整指南见 [`shells/ACADEMIC_WRITING_KIT.md`](ACADEMIC_WRITING_KIT.md)）
   - 不绑定具体课题，不夹带任何方向的专有例子；自带 `my-corpus/` 放你自己方向的公开参考论文，并附带纯 Node.js 文字检查脚本 `check-ai-slop.mjs`；
   - 按“跑脚本查毛病 → 按文章类型和个人参考文风改写 → 屏蔽旧思路复查 → 重跑脚本并留快照推送拍板”的顺序推进，满意后只把正面写作习惯记入 `cortex/domains/academic-writing.md`。
