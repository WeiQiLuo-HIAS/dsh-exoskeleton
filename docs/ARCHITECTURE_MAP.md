# 外骨骼工作台架构垂线地图（Architecture Map）

面向开发者与 AI 代理的一页式源码导航表：每个核心能力用一行映射「入口 → 核心路由与实现模块 → 单测与最小验证命令」。所有测试均使用系统临时隔离目录，不接触用户主目录 `~/.exoskeleton/`。

## 一、核心垂线索引

| 能力域 | 入口（CLI / HTTP / MCP / UI） | 核心路由与实现模块 | 单测与最小验证命令 |
| :--- | :--- | :--- | :--- |
| 独立单实例中枢与内核互斥门禁 | `node daemon/server.mjs` · `GET /health` · Windows Named Pipe / POSIX Socket 单实例铁门 | `daemon/single-instance-gate.mjs` · `daemon/server.mjs` · `daemon/ensure-daemon.mjs` · `loader/workspace-pool.js` | `npx vitest run daemon/server.test.ts` |
| 桌面本体、AI 自动认亲、探头浮窗与离线教具 | `apps/desktop/`（Electron 无边框主窗/侧边标签/角落确认/安装包）· `GET /peek` · `GET /corner-decision` · `/api/exoskeleton/desktop/{discover-ais,connect-ai,direct-brain,kits}` | `daemon/ai-discovery-routes.mjs` · `daemon/builtin-kits-routes.mjs` · `daemon/peek-ui.mjs` · `apps/desktop/src/*` | `npx vitest run daemon/desktop-routes.test.ts` · `npm --prefix apps/desktop test` |
| 宿主薄壳注册与僵尸 PID 巡检 | `POST /api/workbench-v2/shell/{register,unregister}` · `GET /api/workbench-v2/capabilities` | `daemon/server.mjs`（`snapshotShells` 仅 `ESRCH` 判死剔除）· `shells/dsh/index.mjs` | `npx vitest run daemon/server.test.ts` |
| 跨宿主借力总线与幂等守卫 | `GET /api/workbench-v2/capabilities/directory` · `POST /api/workbench-v2/bus/borrow` · `exo_bus(directory\|borrow)` | `daemon/borrow-routes.mjs`（含 `idempotent` / `retrySafe` 守卫）· `shells/examples/borrow-bridge-template.mjs` | `npx vitest run daemon/borrow-routes.test.ts` |
| 扩展器官统一调用 | `POST /api/exoskeleton/organ/call` · `exo_organ(list\|call\|assemble\|surface_state\|adapter_spec)` | `daemon/server.mjs`（`invokeOrganCall`）· `shells/antigravity/server/mcp-server.mjs` | `npx vitest run daemon/mcp-http-routes.test.ts` |
| L2 标准 Streamable-HTTP MCP | `POST /api/exoskeleton/mcp`（固定 4 颗原语 `exo_memory`/`exo_exec`/`exo_bus`/`exo_organ`） | `daemon/mcp-http-routes.mjs` | `npx vitest run daemon/mcp-http-routes.test.ts` |
| L3 命令行入口（`exo` CLI） | `bin/exo.mjs`（`status` / `memory search` / `bus directory` / `bus borrow` / `pair`） | `bin/exo.mjs` · `package.json`（`bin.exo`） | `npx vitest run daemon/mcp-http-routes.test.ts` |
| 本地三轨无向量记忆与默认 Git | `POST /api/exoskeleton/memory/{search,read,propose,mark-stale,feedback}` · `GET /api/exoskeleton/memory/{tree,cards}` | `cortex/store.mjs` · `cortex/search-spine.mjs` · `cortex/store-views.mjs` · `cortex/fs-utils.mjs` · `daemon/cortex-routes.mjs` | `npx vitest run cortex/cortex.test.ts` |
| 4 阶上下文减脂与切窗交接包 | `POST /api/exoskeleton/memory/{hygiene,handoff}` · `GET /api/exoskeleton/memory/blobs/:id` | `cortex/context-hygiene.mjs`（Stage 1–4 + Prefix-Safe）· `daemon/cortex-routes.mjs` · `shells/antigravity/server/mcp-server.mjs`（超 12KB 自动外置） | `npx vitest run cortex/cortex.test.ts` |
| 记忆换机同步（目录 / 私有 Git） | `GET\|POST /api/exoskeleton/memory/sync` · 独立台记忆柜卡片 · 反重力面板资料页卡片 | `cortex/sync.mjs` · `daemon/standalone-ui.mjs` · `daemon/cockpit-script.mjs` · `shells/antigravity/ui-src/app.js` | `npx vitest run cortex/cortex.test.ts daemon/cockpit.test.ts` |
| 手机宿主机联动、审批与记忆脚印 | `GET /api/exoskeleton/mobile/{status,hosts,sessions}` · `POST /api/exoskeleton/mobile/{chat,approve}` | `daemon/mobile-host-routes.mjs`（`wb_ticket` 结案、`wb_sync` 写时间线、`memoryRefs` 脚印、`recentlyResolvedApprovals`）· `core/remote-approval.ts` | `npx vitest run daemon/mobile-host-routes.test.ts` |
| 端到端加密通道与零服务器发现 | `POST /api/exoskeleton/v1/e2ee` · `GET /api/exoskeleton/remote/status` · `GET /api/workbench-v2/mobile/pair-uri` · UDP `:8956` | `daemon/remote-tunnel.mjs`（动态跟随伴侣/守护进程监听端口）· `daemon/e2ee-codec.mjs` | `npx vitest run daemon/remote-tunnel.test.ts` |
| 独立极简人机指挥台与监控仪 | `GET /` · `GET /api/exoskeleton/{vitals,onboarding/detect,undo/list}` · `POST /api/exoskeleton/cockpit/dispatch` | `daemon/standalone-ui.mjs` · `daemon/cockpit-script.mjs` · `daemon/cockpit-styles.mjs` · `daemon/vitals-routes.mjs` | `npx vitest run daemon/cockpit.test.ts` |
| 按需装配面板与任务进度条 | `GET /api/exoskeleton/surface/state` · `POST /api/exoskeleton/surface/{assemble,pin,pulse}` | `daemon/surface-routes.mjs` | `npx vitest run daemon/surface-routes.test.ts` |
| Antigravity L1 原生薄壳与单真值面板 | `shells/antigravity/server/mcp-server.mjs` · `ui://exoskeleton/panel.html` · `hooks/exo-hook.mjs` | `shells/antigravity/server/mcp-server.mjs` · `shells/antigravity/ui-src/{bridge.js,build.mjs}`（直接由 `daemon/standalone-ui.mjs` 构建） | `node shells/antigravity/test/mcp-server.test.mjs` · `node shells/antigravity/test/ui-render-verify.mjs` |
| 离线只读记忆编译与 Delta 尾流 | `POST /api/exoskeleton/memory/compile` · `GET /api/exoskeleton/memory/compiled-view` | `cortex/compiler.mjs` · `cortex/store.mjs` · `daemon/cortex-routes.mjs` | `npx vitest run cortex/compiler-and-probe.test.ts` |
| 洁净盲审与隔离只读历史探针 | `GET\|POST /api/exoskeleton/memory/blind-review` · `POST /api/exoskeleton/memory/probe` · `exo_memory(op="probe")` | `cortex/probe-and-blind.mjs` · `cortex/store.mjs` · `daemon/cortex-routes.mjs` · `daemon/mcp-http-routes.mjs` | `npx vitest run cortex/compiler-and-probe.test.ts` |
| 全局一键急停、预算熔断与模糊扩词 | `GET /api/exoskeleton/safety/status` · `POST /api/exoskeleton/safety/{stop,resume,budget}` · `POST /api/exoskeleton/memory/smart-search` | `daemon/safety-and-assist-routes.mjs` · `daemon/borrow-routes.mjs` · `daemon/server.mjs` | `npx vitest run daemon/safety-and-organs.test.ts` |
| 器官 A：免 `@` 跨宿主协作作战室 | `exo_organ(op="call", organId="war-room")` · `POST /api/exoskeleton/organ/call` | `organs/war-room.mjs` · `daemon/server.mjs`（热插拔注册与急停联动） | `npx vitest run daemon/safety-and-organs.test.ts` |
| 器官 B：弹性蜂群并发防撞与预演合并 | `exo_organ(op="call", organId="adaptive-swarm")` · `POST /api/exoskeleton/organ/call` | `organs/adaptive-swarm.mjs` · `daemon/server.mjs`（热插拔注册、水位与急停联动） | `npx vitest run daemon/safety-and-organs.test.ts` |
| 器官 C：通用循环工作流与示范教具 | `exo_organ(op="call", organId="workflow-loop")` · `POST /api/exoskeleton/organ/call` | `organs/workflow-loop.mjs` · `shells/WORKFLOW_KIT.md` · `shells/ACADEMIC_WRITING_KIT.md` · `shells/examples/workflows/{acoustic-tuning-loop,academic-polishing-loop}.json` · `shells/examples/academic-writing-kit/` | `npx vitest run organs/workflow-loop.test.ts shells/examples/academic-writing-kit/scripts/check-ai-slop.test.ts` |
| 16 个零耦合内核零件与蓝图看板 | `wb_plan` · `wb_ticket` · `wb_submit` · `wb_sync` · `wb_vault` · `wb_mobile` | `core/entry.ts` · `parts/<part-id>/*` · `examples/parts/mobile-companion.mjs` | `npm run check:parts` · `npx vitest run parts/` |

## 二、分层目录约束

- `core/`：内核底盘、公共契约与跨零件共享注册表（如 `core/remote-approval.ts`），构建产物输出至 `dist/kernel.mjs` 与 `dist/contracts.js`。
- `parts/`：16 个零耦合零件，严禁跨零件直接 import（仅允许依赖 `core/` 或零件内部文件），单模块文件严格 `<= 350` 行。
- `cortex/`：本地纯文本三轨记忆、离线只读编译、盲审/探针与 4 阶上下文减脂引擎（零外部向量库、零重依赖）。
- `daemon/`：单实例外骨骼独立中枢、全局安全急停/预算熔断/模糊扩词、HTTP/SSE/E2EE/MCP 路由与独立人机指挥台。
- `organs/`：热插拔一等扩展器官（`war-room.mjs` 跨宿主协作作战室、`adaptive-swarm.mjs` 弹性蜂群防撞调度、`workflow-loop.mjs` 通用循环工作流），单模块严格 `<= 350` 行。
- `shells/`：各宿主原生薄壳（`dsh/`、`antigravity/`、`examples/`），仅做能力协商与极薄转发。
- `bin/`：零依赖命令行入口（`bin/exo.mjs`）。

## 三、全量验证门禁顺序

1. 类型校验：`npm run typecheck`
2. 零件架构与行数校验：`npm run check:parts`
3. 单元与集成测试：`npx vitest run --maxWorkers=2 --testTimeout=20000`
4. 内核与客户端构建：`npm run build`
5. 反重力薄壳端到端验证：`node shells/antigravity/test/mcp-server.test.mjs`
6. 无头双端双主题渲染验收：`node shells/antigravity/test/ui-render-verify.mjs`
