# 借生态与跨宿主借力活教具（`ECOSYSTEM_REUSE_KIT.md`）

## 1. 给普通用户的一句话用法

需要让 AI 操作浏览器、控制桌面软件或调用你电脑上已有的命令行工具时，不用自己折腾配置，直接把这一页发给正在聊天的 AI，然后说一句：

> **“照这份说明，先查一下我电脑上现在有哪些能直接借用的能力；有现成插件或在线软件就优先直接用，缺的话再按里面的模板帮我挂一层轻量薄桥并自测。”**

外骨骼本机中枢专注做好几件跨软件通用的核心基础能力——**我的记忆检索、连接手机、工作区沙盒与撤销修改、实时任务进度面板**。其他外部操作与远程接入能力，优先走下面 4 条路线直接复用，让每款软件各展所长。

---

## 2. 四条借力路线

### 路线 1：优先复用当前宿主自带生态

遇到通用外部操作需求，先看你当前正在用的 AI 软件本身有没有现成工具或官方插件：

- **操控浏览器、调试网页、看网络请求和截屏**：直接在宿主插件市场或 MCP 生态里启用官方浏览器插件（例如 Chrome DevTools 插件或宿主内置浏览器能力），开箱即用，保持更新同步。
- **常见办公、文档或第三方服务接入**：优先在宿主的插件市场或官方 MCP 目录里选择成熟插件，把外骨骼留给跨软件共享的记忆、手机与进度协作。

### 路线 2：跨宿主直接借力

如果你电脑上同时开着多款已经接入外骨骼的桌面 AI 软件（例如反重力与 DeepSeek Harness），它们可以通过外骨骼本机总线直接互相借力，不用你手动复制粘贴来回切窗口。

#### 第 1 步：查整机真实能力地图

先看当前电脑上有哪些宿主在线、哪些真正支持回环调用，以及常见外部能力的推荐路线：

- **在反重力里直接调 MCP 工具**：
  ```json
  exo_bus({ "op": "directory" })
  ```
- **或直接发本机 HTTP 请求**：
  ```text
  GET <apiBase>/capabilities/directory
  ```

返回内容分为 4 块：
- `backbone`：外骨骼脊柱自带的 4 项基础能力；
- `hosts`：当前在线宿主清单，每项明确标明 `callable`（是否真实可回环调用）与 `provides`（对外提供的能力清单）；
- `borrowable`：按能力标识汇总的当前立即可借清单；
- `ecosystemGuides`：常见外部能力（`browser.control`、`desktop.control`、`mobile.companion`、`host.delegate`、`custom.cli`）的当前可用状态与推荐补齐路径。

#### 第 2 步：发起跨宿主借力

确认有在线提供方后，先用 `dryRun: true` 预检命中目标，再正式发起借力：

- **在反重力里委托在线宿主（如 DSH）处理任务**：
  ```json
  exo_bus({
    "op": "borrow",
    "capability": "host.delegate",
    "task": "帮我查看当前项目的进度摘要并给出下一步建议",
    "dryRun": true
  })
  ```
  去掉 `dryRun` 即正式转发；若明确指定某台在线宿主，也可以传 `targetHostId`。
- **或直接发本机 HTTP 请求**：
  ```text
  POST <apiBase>/bus/borrow
  ```
  ```json
  {
    "capability": "host.delegate",
    "task": "整理当前工作区最新状态",
    "fromHost": "antigravity",
    "timeoutMs": 15000
  }
  ```

总线支持两种透明转发模式：
- **`command` 模式**：面向在线桌面 AI 宿主（如 DSH），通过宿主合法的本机回环回调地址转发任务文本；
- **`rpc` 模式**：面向本地工具薄桥，向其本机回环端点发送 `{ capability, action, args, task, fromHost }` 并接收结构化 JSON 返回。

如果当前没有在线提供方（或目标宿主未开放可回环接口），接口会如实返回 `ok: false`、`borrowed: false`、具体原因（`no_provider` 或 `not_callable`）以及对应的生态补齐指引，同时自动避开调用方自身防止死循环。每一次正式借力调用都会写入 SSE 事件流（`bus.borrow`），便于追踪耗时与结果。

### 路线 3：30~80 行零依赖薄桥把本机现有工具接入总线

如果你电脑上已经有现成的命令行工具、Python 脚本、数据处理器或本地小服务，想让反重力、DSH 和其他接入外骨骼的软件一起调用，只需照着随仓附带的零依赖示范模板写一层轻量薄桥：

- **完整可运行示范模板**：[`shells/examples/borrow-bridge-template.mjs`](examples/borrow-bridge-template.mjs)
- **需要反复迭代、自动快照回滚与手机拍板的定制循环流程**：直接配合 [`shells/WORKFLOW_KIT.md`](WORKFLOW_KIT.md)（通用 `workflow-loop` 器官与公开音场调校示范模板）把工具薄桥串成自动化闭环。

#### 4 个接入要点

1. **只监听本机回环地址**：本地 HTTP 服务严格绑定 `127.0.0.1` 随机端口，拦截非回环来访以及带 `x-forwarded-for`、`x-real-ip`、`forwarded` 代理头的请求。
2. **用 `provides` + `mode: "rpc"` 注册能力**：启动后读取 `~/.exoskeleton/runtime.json` 并探活 `GET <origin>/health`，再向 `POST <apiBase>/shell/register` 登记：
   ```json
   {
     "hostId": "my-local-tool",
     "hostName": "我的本地转换工具",
     "pid": 12345,
     "capabilities": ["bridge.rpc"],
     "provides": [
       {
         "id": "tool.convert",
         "label": "本地文档格式转换",
         "description": "调用本机现成命令将文档转为指定格式",
         "mode": "rpc",
         "endpoint": "http://127.0.0.1:54321/borrow"
       }
     ]
   }
   ```
3. **在 `/borrow` 处理函数里调用你的现成工具**：接收 `{ capability, action, args, task, fromHost }`，执行本机命令或脚本后返回 `{ ok: true, reply: "简明结果说明", data: { ... } }`。
4. **退出自动干净注销**：监听 `SIGINT` 和 `SIGTERM`（或在测试调用 `stop()` 时），向 `POST <apiBase>/shell/unregister` 提交 `{ "hostId": "my-local-tool" }` 再关闭端口。

#### 直接试跑示范薄桥

在已有外骨骼中枢运行的电脑上，执行下面命令即可挂载一个示范回声薄桥：

```bash
node shells/examples/borrow-bridge-template.mjs --host-id demo-echo --capability demo.echo
```

挂上之后，任意已连接的 AI 软件就能通过 `exo_bus({ "op": "borrow", "capability": "demo.echo", "action": "echo", "task": "测试联通" })` 直接调用它。

### 路线 4：借任意远程宿主壳 + `exo://` 协议实现免服务器手机电脑一体化

出门在外想用手机操控家里电脑上的整套外骨骼（查进度、给在线 AI 宿主发指令、批确认、翻记忆和撤销改动），又想顺手衔接口袋里手机本机安装的 `ShellMind` 做后台操作，不用单独购买云服务器，直接复用下面这套与具体软件解耦的通用方案：

- **独立核心自带手机竖屏自适应界面**：整套能力直接建在外骨骼独立核心控制台（`daemon/`）和中立手机接口（`GET /api/exoskeleton/mobile/hosts`、`GET /api/exoskeleton/mobile/status`、`POST /api/exoskeleton/mobile/chat`、`POST /api/exoskeleton/mobile/approve`）之上，**不绑定任何单一 AI 软件**。当屏幕宽度进入手机竖屏范围时，界面自动切换为大字号、单列排版和 44px 易点触控按钮，无横向溢出。
- **两种打开方式，同一套操作体验**：
  1. **借任意自带远程通道的宿主壳（推荐免配置用法）**：如果常用的桌面 AI 软件本身提供官方远程网页或移动入口，直接在其远程界面里打开「外骨骼」薄壳面板即可零穿透遥控整台电脑的外骨骼核心、背后在线的 DSH 与本地工具薄桥、我的记忆与一键审批。仓库随附的反重力（Antigravity）官方薄壳面板就是首个现成示范壳；任何其他支持远程面板或插件侧栏的宿主，只需把 `mobile_hosts` / `mobile_chat` / `mobile_approve` / `mobile_pair_uri` 四个轻量转发动作接到本机中枢，即可获得同等手机竖屏体验。
  2. **手机浏览器直开独立核心控制台**：在局域网、Tailscale 或 Cloudflare 加密隧道连通后，直接用手机浏览器打开独立核心 `uiUrl`，同样自动进入单列手机排版，可选择在线宿主（自动分派 / DSH / Antigravity / 其他在线宿主）直发指令并一键拍板待确认事项。
- **`exo://pair` 协议一键接力本机原生 `ShellMind`**：在独立核心控制台的「连接手机」卡片或远程宿主壳的「外骨骼」面板里，都提供标准的 `exo://pair?...` 深链按钮（**「在本机 ShellMind 中打开并导入」** / **「唤起本机 ShellMind」**）。在手机上点一下，就会直接唤起本机安装的原生 `ShellMind` 应用自动导入一码全包直连配置（点击同时复制链接到剪贴板兜底），把电脑端的远程大脑和手机本地副屏手脚自然接成一体。

#### 3 步快速体验

1. 在电脑上保持外骨骼独立中枢运行，按需打开 DSH、反重力或其他已接通外骨骼的桌面 AI 软件。
2. 在手机上打开自带远程入口的宿主「外骨骼」面板（或通过局域网 / Tailscale / Cloudflare 隧道在手机浏览器打开独立核心 `uiUrl`），选择「自动分派」或具体在线宿主发出一条指令，并在有待确认事项时直接点选拍板按钮。
3. 需要手机本地后台执行或离线同步记忆时，点击页面里的「在本机 ShellMind 中打开并导入」，直接拉起手机上的 `ShellMind` 完成接力。

---

## 3. 接完薄桥或远程壳后的快速验收

1. **目录可见且真实可调**：请求 `GET <apiBase>/capabilities/directory`（或 `exo_bus({ "op": "directory" })`），确认你的薄桥出现在 `hosts` 中且 `callable: true`，能力出现在 `borrowable` 里。
2. **预检与实调双通**：先带 `dryRun: true` 确认命中了正确的回环 `endpoint`，再发起一次真实 `borrow` 调用并核对返回的 `reply` 和 `data`。
3. **退出零残留**：按 `Ctrl+C` 或调用 `stop()` 停掉薄桥后，再次查看能力目录，确认该 `hostId` 已立即移除且后台无残留进程。
