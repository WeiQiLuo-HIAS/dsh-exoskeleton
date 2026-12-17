# DSH L1 原生薄壳适配器（`shells/dsh/`）

本目录是 **DeepSeek Harness（DSH）** 接入单实例外骨骼独立中枢的 L1 原生薄壳适配层。它在 100% 保留 DSH 现有内嵌插件体验与 `wb doctor` 全绿的前提下，负责把 DSH 独有的原生宿主特权上报给本机外骨骼独立中枢（`~/.exoskeleton/runtime.json`），让多软件共享同一根本地外骨骼脊柱。

## 默认非侵入协同模式

- **不改变现有 DSH 启动流程**：DSH 原生插件入口 `loader/index.js` 照常运行，无需强制启动额外进程。
- **静默探活与登记**：挂载时通过 `createDshShellBridge()` 只读检查 `~/.exoskeleton/runtime.json` 并探活 `GET /health`；发现本机独立中枢存活后，发送 `POST /api/workbench-v2/shell/register` 登记 `hostId: "dsh"`、版本号、当前工作区与 6 项 DSH 特权能力。
- **零阻塞降级与干净退出**：无独立中枢或网络探测失败时静默降级、0 报错、0 阻塞、不往 `~/.exoskeleton/` 写任何文件；插件停用或退出时自动调用 `POST /api/workbench-v2/shell/unregister` 清理登记。
- **按需自动拉起**：如需由 DSH 主动拉起独立中枢，可传入 `autoStartDaemon: true` 或设置环境变量 `EXOSKELETON_DAEMON=1`，底层自动复用 `daemon/ensure-daemon.mjs` 的单实例原子锁逻辑。

## DSH L1 薄壳的 4 个核心对接点

| 对接点 | 对应能力位 | DSH 宿主原语 / 文件落点 | 作用与同步方式 |
| :--- | :--- | :--- | :--- |
| **1. 宿主原生右侧栏与设置页** | `ui.embedPane` | `parts/virtual-cursors/client/27-native-sidebar.js`（`sidebarRight` / `sidebarRightTabs` + `sidebar.right.pane.tab` + `settings.section`） | 直接复用 DSH 官方右侧边栏与设置页容器，仅在当前会话首次产出预览/待审批且宽屏时温和展开；老版本缺失该槽位时自动退回浮窗抽屉。 |
| **2. 输入框上方 0px 轻提示把手** | `ui.inputDock` | `parts/virtual-cursors/client/28-input-dock.js`（`conversation.input.dock`） | 空闲时返回 `null` 占 0 像素，仅在有未确认预览、待审批或进行中任务时轻浮一行把手，零侵入原生输入框 DOM。 |
| **3. 会话控制与无感回合观测** | `session.wake`、`hook.observeTurn` | `loader/host-config.js`（`sessionController`）+ `loader/index.js`（`tools/pre-execute`、`tools/post-execute`、`agent/assistant-stream`、`ctx.jobs.events`） | 借用宿主原生会话创建、唤醒、转向与流式/作业活性事件，把实时进展同步至外骨骼事件流，不采用定时轮询。 |
| **4. 物理工具收束与桌面让路护栏** | `guard.confineTools`、`guard.cuaGuard` | `loader/host-bridge.js`（`agent/created` + `tools.restrict`）+ `loader/index.js`（`cua/operation-submit` + `cua-activity`） | 在工具层物理屏蔽主控/子代理的越权工具，并监听人工键鼠活动与桌面 CUA 操作，向中枢声明这两项 DSH 专属物理护栏。 |

## 程序化调用示例

```js
import {
  DSH_SHELL_CAPABILITIES,
  createDshShellBridge,
} from "./shells/dsh/index.mjs";

const bridge = createDshShellBridge({
  workspaceDir: process.cwd(),
  // autoStartDaemon: false（默认非侵入探活；设为 true 或 EXOSKELETON_DAEMON=1 时自动拉起）
});

// 挂载时非阻塞登记（无中枢时静默返回 { ok: false, degraded: true }，绝不抛错）
await bridge.start();

// 工作区切换时同步更新
await bridge.updateWorkspace("/path/to/another-project");

// 停用或退出时干净注销
await bridge.dispose();
```

## 导出清单

- `DSH_HOST_ID`：固定 `"dsh"`
- `DSH_HOST_NAME`：固定 `"DeepSeek Harness"`
- `DSH_SHELL_CAPABILITIES`：`["ui.embedPane", "ui.inputDock", "hook.observeTurn", "session.wake", "guard.confineTools", "guard.cuaGuard"]`
- `createDshShellBridge(options)`：返回 `{ start, register, sync, updateWorkspace, unregister, dispose, getState, status }`
