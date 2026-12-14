# 04｜本土真机物理现场与免 Root 安卓深坑解剖（中文 Windows × Android 14/15 × 国产定制真机实录）

> **核心导读**：在英文文档和理想家用路由器里一切完美的设计，搬到中文 Windows 笔记本 + 挂着代理 TUN 的某款国产定制 Android 15 真机 + 手机开热点的真实物理现场，会连续撞穿 10 堵肉眼看不见的系统墙。本篇完整保留这些带底层真值、编码细节和 `logcat` 时间戳的真实物理现场，推导出“顺着操作系统物理规律破壁，绝不硬刚”的真机工程心智。

---

## 一、先摆 10 个真实本土物理现场与底层真值证据

### 现场 1：简体中文 Windows `arp -a` GBK 乱码导致热点邻居全清 0（2026-12-13 实锤）
- **原代码现场（`<repo>/examples/parts/mobile-companion.mjs:1594`）**：
  > `if (process.platform === "win32" && !/dynamic|动态/i.test(trimmed)) continue;`
- **实测物理真相**：Node.js `execFile("arp", ["-a"])` 默认按 UTF-8 解码，但简体中文 Windows 命令行的默认 OEM 代码页是 **GBK（CP936）**。`arp -a` 输出的 `"动态"` 二字被解码成乱码 `̬`，正则 `!/dynamic|动态/i` 将**中文 Windows 下所有 ARP 邻居条目 100% 过滤成了 0 条**（在英文 Windows 下匹配 `dynamic` 能过，一上中文 Windows 全军覆没）！同时 Android 11+ 个人热点网关不再固定 `.1`（本机实测为随机后缀如 `.242` / `.81`），叠加上面乱码，热点探测瞬间扑空。

### 现场 2：手机开热点给电脑，两边连撞 4 堵操作系统物理墙
- **实测真机（某款国产定制 Android 15 真机开热点，桌面主机拿到示例私网段 `192.168.x.x`）**：
  1. **Windows Public 防火墙静默吞包**：Windows 连上新手机热点默认标记为 `Public`（公用网络），系统内核防火墙静默丢弃手机主动发向电脑 `:8952` HTTP、`:8954` UDP、`:5353` mDNS 的全部入站包；
  2. **Android 10+ SELinux 封杀普通 App 读 ARP 表**：无 Shizuku/Root 时普通 App 读 `/proc/net/arp` 和 `ip neigh` 全返回空，手机压根查不到连在自己热点上的电脑 IP；
  3. **Android SoftAP 网卡脱离 `ConnectivityManager` + TUN VPN 路由劫持**：手机热点网卡（`ap0`/`wlan1`/`swlan0`）不在 `ConnectivityManager.getAllNetworks()` 中，普通 `HttpURLConnection` 就算挂了 `Proxy.NO_PROXY` 仍会被默认路由吸进 `tun0` VPN 或蜂窝 `rmnet0`；
  4. **手机 UDP `:8954` 自回声乌龙**：手机广播 `DSH_EXOSKELETON_FIND_HUB` 找电脑时，手机自己的 `:8954` 监听收到后竟冒充电脑回包（无 `role` 标识），把自己 `:8953` 写进了电脑候选名单！

### 现场 3：电脑与手机的代理/VPN 与死本地代理陷阱（用户不可触碰红线）
- **实测现场**：
  - 用户电脑与手机高度依赖 Clash/Mihomo/CatBox 等代理维持账号与外网访问（**严禁动用户 VPN/代理规则！**）；
  - 电脑侧 Clash TUN / Wintun / Tailscale / ZeroTier / WSL 虚拟网卡会抢走 `0.0.0.0` 默认路由（如 `198.18.0.1` Fake-IP），还会把 `/24` 扫描变成几百次 ARP 风暴挤爆无线队列；本地测试/自检脚本不带 `--noproxy "*"` 时请求 `127.0.0.1` 也会被代理劫持；
  - 手机侧存在“只监听不转发”的死本地代理端口（如挂起的 `127.0.0.1:7890`）时，直连探针超时一次就被写死进路由缓存，拖死后续全部局域网请求。

### 现场 4：Android 14 勿扰模式写入后 3 毫秒被系统静默回滚（2026-12-14 `logcat` 铁证）
- **实测环境**：Android 14 虚拟机，ShellMind 已获 `WRITE_SECURE_SETTINGS` 授权，但未获系统 `NotificationManager.isNotificationPolicyAccessGranted` 放行。
- **操作与 `logcat` 精确时间线**：
  - 点击「🌙 开启勿扰」，App 写入 `Settings.Global.zen_mode` 返回 `true`，随即向用户报喜：`🌙 勿扰已开（可点 ↩ 撤回）`。
  - 底层系统日志与 `adb shell settings get global zen_mode` 真值打假：
    ```text
    00:33:29.177 I vol.Events: writeEvent zen_mode_changed important_interruptions
    00:33:29.180 I vol.Events: writeEvent zen_mode_changed off
    $ adb shell settings get global zen_mode  ->  0
    ```
  - **短短 3 毫秒就被 Android 14 系统强行回滚关闭！** 不做延迟回读（如 `80ms`）就汇报成功，等于当场谎报。

### 现场 5：Android 14/15 `pm grant` 退出码 0 却毫无作用的权限断层（2026-12-13 实测）
- **现场**：严格逐条跑完旧版 `BEGINNER_GUIDE_ZH.md` 的 5 条 `adb shell` 命令（全部退出码 `0`），回 ShellMind 刷新体检，检查 3 依然红叉 `FAIL`：
  > `WRITE_SECURE=true, WRITE_SETTINGS=false, DUMP=true, USAGE_STATS=false`
- **根因**：① 文档漏了 `WRITE_SETTINGS`；② 在 Android 14/15 下，`WRITE_SETTINGS` 与 `PACKAGE_USAGE_STATS` 属于 **AppOps 权限**，单跑 `pm grant` 虽然返回退出码 `0` 但根本不生效，必须使用 `adb shell appops set io.github.shellmind WRITE_SETTINGS allow` 和 `adb shell appops set io.github.shellmind GET_USAGE_STATS allow`。

### 现场 6：系统浅色模式导致全应用 Toast 变成“白底白字空白灰药丸”（2026-12-13 实测）
- **现场**：虚拟机系统处于浅色模式，ShellMind 使用 `Theme.DeviceDefault.NoActionBar` + 暗色自定义白字 `#F3F4F6`。点击无线配对按钮后，底部弹出一个**完全看不见字体的灰白空白药丸**，让人以为 UI 崩了。
- **根因**：`Theme.DeviceDefault` 跟随系统浅色主题渲染浅底 Toast，叠加暗色主题白字导致对比度归零；改用显式暗色基主题 `Theme.Material.NoActionBar` + `ApplicationContext` 弹 Toast 彻底根治。

### 现场 7：纯 4G 移动网络探活卡 35 秒 + 5 秒高频心跳反 Doze
- **现场**：某款国产定制 Android 15 真机仅开 4G（未连 Wi-Fi、未开热点、无 USB 隧道）打开「🖥 电脑联动」，页面停在 `🔄 正在核实电脑连接...` 足足 **30~35 秒** 才落定 `⚪ 电脑当前未连接`——原因是手机拿着旧的局域网私网 IP（`192.168.x.x` / `10.x.x.x`）和子网扫描在 4G 公网里挨个死等 TCP 超时。
- **另一面**：Android 锁屏后会进 Doze 休眠，若搞 5 秒高频定时心跳，一方面疯狂耗电被国产 ROM 查杀，另一方面锁屏一延迟心跳就超过 15 秒，反而把活连接误判成“假离线”。

### 现场 8：跨进程 `uid=2000` 升级残留、无损升级红线与 ADB 休眠半开
- **真实事故**：
  1. `sm_shz_hub`（`uid=2000`）在 APK 无损覆盖升级后，旧进程仍挂着旧 `base.apk` 的 `CLASSPATH`，必须按新 `pm path` 重启守护并静默广播唤醒伴侣；开启防检测隐身模式时必须同步停掉 `sm_shz_hub`；
  2. 日常主力真机存有用户的真实历史对话、密钥和配对，**严禁 `adb uninstall` 或 `pm clear`**，永远用同签名 `adb install -r`；且部分国产定制 ROM 熄屏时执行 `adb install -r` 会无限挂起等待屏幕点「安全中心允许 USB 安装」，休眠后本地 `adb.exe` USB 句柄还可能半开僵死（需独立常驻进程保活隧道）；
  3. 手机 USB 模式若停在 `MIDI / 仅充电`（非 ADB 调试组合接口）而未切到「文件传输」，`adb devices` 看不到设备但 Windows PnP 仍能识别到硬件。

### 现场 9：国产 ROM 语音碎片化、全角中文斜杠与私有目录导出不可见
- **真实事故**：
  1. 国产 ROM 多缺标准外部 `RecognitionService`，Android 14/15 后台 `bindService` 调讯飞输入法易受限制，需配 1150ms 看门狗自动降级 WAV 录音传电脑；外部识别器曾漏重置 `userCancelled = false` 致出错不兜底；
  2. 中文输入法下敲 `／compact`、`／export`（全角斜杠）曾被当成普通聊天报缺 API Key；
  3. `/export` 写进 `/data/user/0/io.github.shellmind/files/exports/` 私有目录，免 Root 手机文件管理器完全看不见（必须写入公共 `Downloads` + 复制剪贴板 + 拉起系统分享面板）。

### 现场 10：Windows + Android `compileSdk 35` 单测与本地构建陷阱
- Windows 下 Android `compileSdk 35` JVM 单元测试**不可用 `com.sun.net.httpserver.HttpServer`**（必须用 `java.net.ServerSocket` 自建极简测试服务端）；
- Windows 下并行跑大量 `git init` 单元测试时默认 5 秒超时易偶发抖动，需控制并发或适当放宽测试超时。

---

## 二、逐条解剖：这 5 条本土真机物理铁律是怎么推导出来的？

### 规律 1：跨端网络绝不硬刚 OS 防火墙——顺着「单向破壁即建全等价双向」的物理方向走
- **从哪里看出来的**：对比 `现场 1` 和 `现场 2`。手机开热点时，“手机找电脑”天生撞 Windows Public 防火墙 + Android 10 ARP 禁令 + SoftAP 路由三座大山；而“电脑出门找手机热点网关”天生绕过三座大山——前提是**修掉中文 Windows `arp -a` GBK 乱码过滤（不依赖匹配 `"dynamic|动态"`，直接解析合法私网 IPv4 + 单播 MAC，并辅以 PowerShell `Get-NetNeighbor`/`Get-NetRoute`）**、**过滤虚拟网卡与 `198.18.0.0/15` Fake-IP**、**电脑补 `_shellmind._tcp.` mDNS 浏览动态端口**、以及**手机停发 `FIND_HUB` 自回声**。一旦电脑敲通手机，立即把双向通道（含全等价反向中继）全跑起来；若用户先在手机点搜撞防火墙，直接用大白话指路去电脑点一下反连。
- **给未来 LLM 的思考引导**：写任何局域网/热点发现或解析 Windows 命令输出的代码前，立刻自问——*“简体中文 Windows 输出 GBK 乱码时我的正则会不会把结果滤成 0？用户开着 Clash TUN 和热点 Public 防火墙时，单向能不能打通并撑起全部双向功能？”*

### 规律 2：任何系统控制动作必须遵循「写后延迟真值回读（Post-Write Delayed Readback）」
- **从哪里看出来的**：看 `现场 4`（Android 14 勿扰 3ms 回滚）和 `现场 5`（`pm grant` 返回 0 却无效）。Android 14+ 对安全设置、勿扰、亮度、隐身（关 ADB/无障碍）存在权限静默拒绝甚至**写入成功 3ms 后由系统回滚**的行为。
- **错例 vs 正确对照**：
  - ❌ `危险假成功`：`Settings.Global.putInt(...)` 返回 `true` 就立刻弹「🛡 已进入防检测隐身，可放心开银行/游戏」或「🌙 勿扰已开」。
  - ✅ `真值回读`：先检对应系统授权（`NotificationManager.isNotificationPolicyAccessGranted` / `WRITE_SECURE_SETTINGS`），写后等待 ~80ms 再次回读真实系统值（`adb_enabled` / `screen_brightness` / `zen_mode`），**真变了才报成功，没变直接诚实拒绝并附系统授权直达按钮**。
- **给未来 LLM 的思考引导**：每写一个系统开关或授权引导命令，自问——*“命令返回 0 或 API 返回 true 之后，系统底层真值 100ms 后真的变了吗？文档里的 ADB 授权命令在 Android 14/15 真机上跑完体检真的全绿吗？”*

### 规律 3：绝不碰用户 VPN，本地绕过代理、手机端分网络快判与事件驱动省电
- **从哪里看出来的**：看 `现场 3` 和 `现场 7`。永远不动用户的代理软件配置；电脑端脚本本地请求一律显式 `--noproxy "*"`；手机端检测有 `TRANSPORT_VPN` 不叠加本地代理、死代理先探活遇 `IOException` 秒切直连；仅走 4G 蜂窝且无热点时，直接跳过 RFC1918 私网 IP 和子网盲扫（仅留 `127.0.0.1` 隧道与 Tailscale），**将 35 秒等待压进 2 秒内**；平时锁屏后台 **0 高频心跳**，仅靠打开页面、`NetworkCallback` 切网回调和真实请求回执刷新状态，隐身模式 0 流量。
- **给未来 LLM 的思考引导**：写任何网络探测或重试循环前，自问——*“如果手机现在只连 4G 走在电梯里，这段代码会让用户干等 30 秒还是耗光一夜电？”*

### 规律 4：真机操作严守「无损升级、不碰隐私、防息屏挂死」三条铁律
- **从哪里看出来的**：看 `现场 8`。对用户真实手机：① 永远只用同签名 `adb install -r`，严禁 `uninstall` / `pm clear`（升级后同步按新 `pm path` 刷新 `uid=2000` 守护）；② 绝不触碰用户锁屏、支付、社交 App 或隐私数据；③ 往真机 `adb install -r` 前先查亮屏状态且必设超时，防安全中心确认弹窗无限挂死后台子智能体！
- **给未来 LLM 的思考引导**：准备对已连接的真机执行任何 ADB 命令前，自问——*“这条命令会不会清掉用户真实数据？如果手机此刻息屏了，这个命令会不会永远卡死不返回？”*

### 规律 5：面向真实中文用户处理好“边角但致命的交互细节”
- **从哪里看出来的**：看 `现场 6` 和 `现场 9`。显式指定暗色基主题防浅色系统白字空白 Toast；斜杠命令同时兼容半角 `/` 与中文输入法全角 `／`；导出文件必须进公共 `Downloads` + 剪贴板 + 系统分享面板让免 Root 用户真能找到；单行输入框显式 `setSingleLine(true)`、悬浮窗文本 `ellipsize` 防压按钮、多标签改 2×3 满屏网格彻底消灭无提示横向溢出。

---

## 三、本土真机与跨网改动前的「5 步物理环境自检链」

1. **中文编码与防火墙**：解析任何 Windows CLI 输出是否摆脱了中英文关键字依赖（抗 GBK 乱码）？热点下 Windows Public 防火墙拦截入站时是否仍能单向反连跑通全部功能？
2. **代理与纯 4G 场景**：所有本机请求是否绕过代理且不碰用户 VPN？手机切到纯 4G 蜂窝网时，探活是否能在 2 秒内诚实落定离线（且不伤 `127.0.0.1` 与 Tailscale）？
3. **Android 14/15 真值回读**：涉及权限与系统开关的代码，写完后是否延迟回读了底层真值？ADB 文档命令是否区分了 `pm grant` 与 `appops set`？
4. **省电与隐身**：后台/锁屏是不是 0 定时高频心跳？开启防检测隐身模式后是否同步停掉了伴侣端口、网络探测与 `uid=2000` 守护？
5. **真机安全与兼容**：安装脚本是否严守无损 `install -r` 且防息屏卡死？系统浅色模式 Toast、中文全角符号、免 Root 文件可见性是否全部过关？
