# 开放扩展平权与单文件微扩展教具（`EXTENSION_KIT.md`）

这份手册面向所有 AI 伙伴（Codex、反重力、DSH 等）与极客开发者。外骨骼提供三类平权槽位与统一宿主契约，让你既能原样挂载成熟的本地工具与专业生态，也能按统一视觉规范现场生成单文件微扩展并热挂载。

---

## 1. 先选对承载方式（三条路线）

| 场景 | 推荐 `hostKind` | 原则说明 |
| --- | --- | --- |
| 已有成熟原生 MCP App 界面（例如 ChemSmith 化学画板） | `mcp_app` | 原样完整承载专业生态本身。外骨骼围绕其提供群聊协同、改前快照、一键推手机与跨扩展协作。 |
| 已有独立运行的本机 Web 界面（例如项目管理后台 `http://127.0.0.1:4100`） | `local_web` | 主舞台原样完整 iframe 承载本机回环页面，并自动附加 `workspaceDir`、`theme`、`slot`、`exoOrigin` 查询参数。 |
| 只有命令行脚本、硬件串口/遥测、自定义表单或轻量工作板 | `micro_html` | 参照模板 [`shells/examples/extensions/custom-space-widget-template.html`](examples/extensions/custom-space-widget-template.html) 生成单文件离线 HTML，宿主自动注入统一主题变量与安全桥接 API。 |

本机已安装的兼容 MCP App 生态（位于 `~/.gemini/config/plugins/`）会由 `GET /api/exoskeleton/extensions` 自动只读识别，并返回在 `detectedEcosystems[]` 中（包含可直接提交的 `mountPayload`），支持一键挂载。

---

## 2. 三级平权槽位与元数据契约

注册接口为 `POST /api/exoskeleton/extensions`（兼容别名 `POST /api/exoskeleton/extensions/register`，或在 `~/.exoskeleton/extensions/<id>.json` 落盘声明，也可调用 `exo_organ({ op: "register_extension", ... })`）。查询列表 `GET /api/exoskeleton/extensions` 支持 `includeDisabled=1` 一并返回已停用扩展（默认只返回启用态）。

### 核心字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 必填，1~64 位字母、数字、`.`、`-`、`_`。 |
| `name` | `string` | 人类可读名称，展示在大屏标签或随行卡标题栏。 |
| `slotTypes` | `string[]` | 三级平权槽位组合，可多选：`stage_tab`（主舞台平权大屏标签）、`side_widget`（右侧随行工作板小卡）、`ai_tool`（注册为群内所有 AI 可调用工具）。 |
| `hostKind` | `string` | `local_web` \| `mcp_app` \| `micro_html`。 |
| `boundWorkspaces` | `string[]` | 绑定到指定工作区绝对路径数组；留空 `[]` 表示全局空间可用。 |
| `replacesDefaultView` | `string` | 可选 `"blueprint"` \| `"preview"` \| `"progress"` \| `"vault"` \| `"memory"` \| `""`（兼容别名 `snapshots` / `files` / `history` 自动归一为 `vault`）。声明后可替代指定内置视图，随时可一键切回内置。 |
| `whenToUse` | `string` | 写入 Agent `manifest` 的触发时机说明，让所有 AI 明确知道何时推荐或调用该扩展。 |
| `kitDoc` | `string` | 对应教具路径，默认 `"shells/EXTENSION_KIT.md"`。 |
| `url` | `string` | `local_web` 的本机回环地址（仅允许 `127.0.0.1`、`localhost`、`[::1]` 的 `http:`/`https:`）。 |
| `htmlPath` | `string` | `micro_html` 的单文件本地 HTML 路径（必须位于 `~/.exoskeleton/extensions/` 或已绑定工作区内，后缀为 `.html`/`.htm`）。 |
| `endpoint` | `string` | 含 `ai_tool` 且走本机 HTTP RPC 时的回环接口地址；若 `local_web` 含 `ai_tool` 但暂未填写，注册仍成功并附带非阻断 `warning` 提示。 |
| `healthUrl` | `string` | 可选，`local_web` 专用的本机回环探活地址（同样严格限制为 `127.0.0.1` / `localhost` / `[::1]`）。 |
| `mcpApp` | `object` | `mcp_app` 的原生生态信息：`{ pluginId, serverName, resourceUri, entryUrl?, nativeParity: true }`。 |
| `persist` | `boolean` | 为 `true` 时同步落盘到 `~/.exoskeleton/extensions/<id>.json`，重启后继续生效。 |

### 热更新配置与启停（`PATCH /api/exoskeleton/extensions/:id`）

支持原地更新已挂载扩展的 `enabled`、`name`、`description`、`url`、`endpoint`、`healthUrl`、`boundWorkspaces`、`replacesDefaultView`、`whenToUse`、`slotTypes`，同样经过严格回环/路径校验并触发 `extensions.updated` 事件：

```bash
curl -X PATCH http://127.0.0.1:<PORT>/api/exoskeleton/extensions/my-project-board \
  -H "Content-Type: application/json" \
  -d '{
    "enabled": false,
    "healthUrl": "http://127.0.0.1:4100/health",
    "replacesDefaultView": "vault"
  }'
```

### 扩展本机健康探活（`GET /api/exoskeleton/extensions/health?id=<id>`）

对目标扩展执行短超时（2500ms）探活，绝不向外网发请求（也可调用 `exo_organ({ op: "extension_health", id: "<id>" })`）：
- `local_web`：对 `healthUrl || url || endpoint` 发起本机回环探活，返回 `{ ok: true, id, hostKind, reachable, statusCode, latencyMs, targetUrl, error? }`；
- `micro_html`：检查本地单文件可读性与目录边界并返回 `reachable`；
- `mcp_app`：返回 `reachable: true` 及原生宿主承载说明。

### 一键替代默认视图与切回内置

- **切换为扩展视图**：`POST /api/exoskeleton/extensions/replace-view`（也支持 `exo_organ({ op: "replace_view", ... })`；视图字段兼容 `view` / `viewKey` / `target` / `defaultView`，且 `snapshots` / `files` / `history` 自动归一为 `vault`）
  ```json
  {
    "view": "vault",
    "extensionId": "my-project-board",
    "workspaceDir": "D:\\projects\\demo"
  }
  ```
- **随时一键切回外骨骼内置视图**：
  ```json
  {
    "view": "vault",
    "restoreBuiltin": true,
    "workspaceDir": "D:\\projects\\demo"
  }
  ```
  省略 `workspaceDir` 表示全局切换；传入 `workspaceDir` 表示仅对该空间生效。`GET /api/exoskeleton/extensions?workspaceDir=...` 返回的 `activeViewReplacements` 字段随时给出 `blueprint` / `preview` / `progress` / `vault` / `memory` 各默认视图的实际生效归属（扩展 `id` 或 `null` 表示内置）。

---

## 3. 宿主自动注入的 CSS 设计变量（亮 / 暗双色）

访问 `GET /api/exoskeleton/extensions/view?id=<extId>&theme=<light|dark>&workspaceDir=<ws>&slot=<stage_tab|side_widget>` 时：
- 对于 `micro_html`，宿主会自动在 `<head>` 注入 `<style id="exo-injected-theme">`，并在 `<html>` 根节点写入 `data-theme="light|dark"` 与 `data-exo-slot="stage_tab|side_widget"`。
- 对于 `local_web` / `mcp_app`，接口返回经过安全校验的宿主元数据 JSON（含 `embedUrl` 或原生 `mcpApp` 描述），供主舞台原样完整承载。

### 自动注入变量清单

| CSS 变量 | 亮色主题（暖纸白） | 深色主题（深墨夜） | 用途 |
| --- | --- | --- | --- |
| `--exo-bg` / `--exo-bg-canvas` | `#F7F7F5` | `#141716` | 页面主画布背景 |
| `--exo-bg-sidebar` / `--exo-bg-shell` | `#F2F1EC` | `#1A1E1C` | 侧栏、次级容器、分段槽底色 |
| `--exo-bg-surface` / `--exo-surface` | `#FFFFFF` | `#1E2321` | 主卡片表面 |
| `--exo-bg-subtle` | `#EFECE6` | `#252B28` | 弱强调块、标签底色、输入框底色 |
| `--exo-bg-hover` | `#F2F1EC` | `#29302D` | 悬停态背景 |
| `--exo-border` / `--exo-border-subtle` | `#E5E4DF` | `#2D3532` | 常规 1px 细边框与分割线 |
| `--exo-border-strong` | `#D4D2C9` | `#3E4844` | 控件强调边框、焦点外框 |
| `--exo-accent` / `--exo-primary` | `#1F6F5B` | `#38A389` | 主色森林青（主按钮、激活态、图标强调） |
| `--exo-accent-hover` | `#185A4A` | `#47B89D` | 主色悬停态 |
| `--exo-accent-soft` | `rgba(31, 111, 91, 0.10)` | `rgba(56, 163, 137, 0.16)` | 主色浅底高亮 |
| `--exo-accent-border` | `rgba(31, 111, 91, 0.26)` | `rgba(56, 163, 137, 0.34)` | 主色徽章细边框 |
| `--exo-ink` / `--exo-ink-primary` | `#1E201E` | `#EDF0EE` | 主标题与正文 |
| `--exo-ink-secondary` | `#5A5C58` | `#A9B2AE` | 次级说明文字 |
| `--exo-ink-muted` | `#767872` | `#7E8883` | 弱提示、时间戳、单位 |
| `--exo-ink-inverse` | `#FFFFFF` | `#141716` | 深底/主色按钮文字 |
| `--exo-ok` / `--exo-ok-soft` | `#1F6F5B` / `rgba(31,111,91,0.10)` | `#38A389` / `rgba(56,163,137,0.16)` | 正常、已就绪状态 |
| `--exo-amber` / `--exo-amber-soft` | `#D97706` / `rgba(217,119,6,0.12)` | `#F0A23A` / `rgba(240,162,58,0.16)` | 待确认、阈值预警 |
| `--exo-alert` / `--exo-alert-soft` | `#D9463E` / `rgba(217,70,62,0.10)` | `#EF6B63` / `rgba(239,107,99,0.16)` | 告警、急停、错误 |
| `--exo-radius-xs` / `sm` / `md` / `lg` / `pill` | `6px` / `8px` / `12px` / `16px` / `9999px` | 同左 | 圆角体系 |
| `--exo-shadow-sm` / `--exo-shadow-md` | 柔和暖灰阴影 | 柔和深色阴影 | 卡片轻阴影 |
| `--exo-font-sans` / `--exo-font-mono` | 系统无衬线 / 等宽栈 | 同左 | 离线零 CDN 字体栈 |

---

## 4. `window.ExoskeletonBridge` 消息协议与安全边界

宿主在渲染 `micro_html` 时同步注入冻结对象 `window.ExoskeletonBridge`，微扩展通过该对象与外骨骼主台同源通信。

### 微扩展侧 JS API

```js
// 读取与订阅主题（"light" | "dark"）
const theme = window.ExoskeletonBridge.getTheme();
const offTheme = window.ExoskeletonBridge.onThemeChange((nextTheme) => { ... });

// 读取与订阅当前空间路径
const ws = window.ExoskeletonBridge.getWorkspace();
const offWs = window.ExoskeletonBridge.onWorkspaceChange((nextWs) => { ... });

// 向当前空间群聊发消息（可 @ 指定在线 AI）
await window.ExoskeletonBridge.sendChatMessage({
  mention: "Codex",
  text: "CO2 采样超过 1200 ppm，请检查风扇 PWM 策略。"
});

// 向当前空间群聊发结构化卡片
await window.ExoskeletonBridge.sendChatCard({
  mention: "Codex",
  title: "硬件遥测异常",
  summary: "采样节点 2 连续 3 帧超出阈值，需要排查滤波参数。",
  fields: [
    { label: "当前值", value: "1260 ppm" },
    { label: "目标区间", value: "400 - 1000 ppm" }
  ]
});

// 一键把当前工作区成品文件推送到已连接手机 ShellMind
await window.ExoskeletonBridge.pushFileToMobile({
  filePath: "reports/co2-summary.pdf",
  title: "今日 CO2 曲线报告",
  mimeType: "application/pdf"
});

// 发送轻量状态提示、拉取最新上下文或发起受控宿主动作
window.ExoskeletonBridge.notify("已完成最新一帧采样", "info");
await window.ExoskeletonBridge.requestContext();
await window.ExoskeletonBridge.requestHostAction("refresh_telemetry", { sensor: "co2" });
```

> `requestHostAction(action, payload)` 签名：`action` 为不超过 80 字的受控宿主动作名，`payload` 为可选 JSON 对象（自动附带当前 `workspaceDir` 并返回 `Promise` 等待主台 `exo:bridge.reply` 回执）。

### 底层同源 `postMessage` 帧格式

- **统一信封**：
  ```json
  {
    "channel": "exo.extension.bridge",
    "protocol": "exo-extension-bridge/v1",
    "extensionId": "space-telemetry-widget",
    "slot": "side_widget",
    "type": "exo:chat.send",
    "requestId": "exo-1-1735123456789",
    "payload": { "...": "..." }
  }
  ```
- **微扩展 -> 主台 `type`**：
  - `exo:extension.ready`：微扩展完成初始化挂载；
  - `exo:context.request`：请求最新主题与空间上下文；
  - `exo:chat.send`：请求向当前空间群聊发消息或卡片；
  - `exo:mobile.push_file`：请求推送工作区文件至手机 `ShellMind`；
  - `exo:ui.notify`：请求显示一条轻量提示；
  - `exo:host.action`：请求执行受控扩展宿主动作。
- **主台 -> 微扩展 `type`**：
  - `exo:theme.sync`（`{ channel, type, theme: "light"|"dark" }`）：同步主题切换；
  - `exo:workspace.sync`（`{ channel, type, workspaceDir }`）：同步空间切换；
  - `exo:bridge.reply`（`{ channel, type, requestId, payload }`）：对应 `requestId` 的异步回执。

### 内置安全边界

1. **零外链离线 CSP**：`micro_html` 响应强制附带 `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`。所有样式、脚本和 SVG 必须内联在单个 HTML 文件内，零外部 CDN。
2. **同源严格校验**：桥接垫片只向 `window.location.origin` 发送消息，并校验来信的 `event.origin` 与 `event.source === window.parent`。
3. **路径与回环锁死**：`micro_html` 仅允许位于 `~/.exoskeleton/extensions/` 或已绑定工作区目录内的 `.html`/`.htm` 文件，并校验真实路径防软链逃逸；`local_web` 仅允许 `127.0.0.1`、`localhost`、`[::1]` 本机回环地址。

---

## 5. 三端自适应排版规范

微扩展需同时适配三种常见宿主尺寸，一套单文件 HTML 即可通吃：

1. **右侧随行卡（`side_widget`，宽度约 300~340px）**：
   - 监听 `html[data-exo-slot="side_widget"]` 与 `@media (max-width: 420px)` 切为单列紧凑布局；
   - 顶部标题与模式切换换行友好，核心指标卡片最多 2 列并排，正文与按钮宽度不溢出、零横向滚动条；
   - 次要细节支持折叠或只展示摘要，关键动作一键直达群聊。
2. **主舞台大屏标签（`stage_tab`，宽度 760px 以上）**：
   - 自动展开为双栏网格或宽幅指标条，完整展示图表、列表与操作区，边距舒展（16~20px），保持暖纸白卡片层次。
3. **手机竖屏（`@media (max-width: 480px)`）**：
   - 全单列堆叠，正文字号不小于 `14px`，所有可点击按钮高度至少 `44px`，底部保留安全留白方便拇指操作。

---

## 6. 快速上手与注册命令示例

> **动态端口获取**：外骨骼本地中枢端口并非固定写死，实际 `<PORT>`（或完整 `origin`）请从 `~/.exoskeleton/runtime.json` 的 `origin` 字段，或调用 `exo_bus(op="manifest")` 读取 `manifest.liveSnapshot.runtime.origin` 获取。

### 示例 A：挂载随仓单文件微扩展模板

先将模板复制到 `~/.exoskeleton/extensions/custom-space-widget.html`（或目标项目目录内），再调用注册接口：

```bash
curl -X POST http://127.0.0.1:<PORT>/api/exoskeleton/extensions \
  -H "Content-Type: application/json" \
  -d '{
    "id": "space-ops-widget",
    "name": "空间任务与遥测板",
    "slotTypes": ["stage_tab", "side_widget"],
    "hostKind": "micro_html",
    "htmlPath": "custom-space-widget.html",
    "boundWorkspaces": [],
    "replacesDefaultView": "",
    "whenToUse": "需要在空间大屏或右侧随行卡查看轻量任务清单、设备遥测并一键呼叫群内 AI 排查时打开。",
    "description": "任务与遥测双态微扩展，风格与外骨骼暖纸白/森林青完全一致。",
    "persist": true
  }'
```

挂载后可直接打开验证主题注入效果：
```text
GET http://127.0.0.1:<PORT>/api/exoskeleton/extensions/view?id=space-ops-widget&theme=light&slot=side_widget
```

### 示例 B：原样挂载本机 Web 项目管理插件并一键替换默认进度视图

```bash
curl -X POST http://127.0.0.1:<PORT>/api/exoskeleton/extensions \
  -H "Content-Type: application/json" \
  -d '{
    "id": "geek-project-board",
    "name": "极客项目管理台",
    "slotTypes": ["stage_tab", "ai_tool"],
    "hostKind": "local_web",
    "url": "http://127.0.0.1:4100/",
    "endpoint": "http://127.0.0.1:4100/api/rpc",
    "boundWorkspaces": ["D:\\projects\\co2-meter"],
    "replacesDefaultView": "progress",
    "whenToUse": "查看或更新 co2-meter 项目的自定义看板任务与进度节点时调用。",
    "persist": true
  }'
```

需要随时恢复外骨骼自带进度页时执行：
```bash
curl -X POST http://127.0.0.1:<PORT>/api/exoskeleton/extensions/replace-view \
  -H "Content-Type: application/json" \
  -d '{
    "view": "progress",
    "restoreBuiltin": true,
    "workspaceDir": "D:\\projects\\co2-meter"
  }'
```

### 示例 C：一键挂载自动探测到的 ChemSmith 原生画板

先查询 `GET http://127.0.0.1:<PORT>/api/exoskeleton/extensions`，在返回的 `detectedEcosystems` 中找到 `chemsmith-native-canvas`，将其 `mountPayload` 直接提交给 `POST /api/exoskeleton/extensions`（或由 Agent 调用 `exo_organ({ op: "register_extension", ...mountPayload })`），即可在主舞台原样完整承载 ChemSmith 化学画板，同时保留外骨骼的群聊协作、改前无损快照与一键推手机 PDF 能力。

### 示例 D：卸载已挂载扩展（两种对称方式）

- **RESTful DELETE 卸载**：
  ```bash
  curl -X DELETE http://127.0.0.1:<PORT>/api/exoskeleton/extensions/space-ops-widget
  ```
- **POST 卸载（兼容旧客户端及 Agent `exo_organ(op="unregister_extension")`）**：
  ```bash
  curl -X POST http://127.0.0.1:<PORT>/api/exoskeleton/extensions/unregister \
    -H "Content-Type: application/json" \
    -d '{"id": "space-ops-widget"}'
  ```
卸载后会自动清理关联的默认视图替换并恢复内置默认能力。

---

## 7. 开箱即用示范模板

完整零 CDN 单文件模板位于：
- [`shells/examples/extensions/custom-space-widget-template.html`](examples/extensions/custom-space-widget-template.html)

Agent 为任意新空间现场定制专属面板时，可直接基于该模板替换数据源与文案，保留 `--exo-*` CSS 变量与 `window.ExoskeletonBridge` 调用方式，即可获得大屏标签、320px 随行卡与手机竖屏三端一致的原生体验。
