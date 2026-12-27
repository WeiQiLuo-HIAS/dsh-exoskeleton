# 多人协作与自建加密中继指南

外骨骼内置的「多人协作」支持 **3 人及以上** 各自带着自己电脑里正在运行的真实 AI 会话（Antigravity / Codex / DSH / 网页版 AI）坐进同一个共享房间里协作开发。

核心原则很简单：
- **人类随便聊，零 AI 消耗**：只要不 `@` 某个 AI，大家在群里怎么讨论都不会惊动任何 AI，也不费额度。
- **一 `@` 就带上全量漏掉的讨论直插原会话**：点名 `@某个AI` 或 `@全员AI` 时，系统自动把该 AI 上次参与之后的所有人类讨论、当前分工和待验收 PR 打包，**直接插入**对应队友电脑上的真实会话，保留各自本地代码库、未提交改动和全部工具链。
- **无官方中心服务器，聊天记录端到端加密**：房间密钥只存在你们互发的邀请链接（`exo-swarm://join?...`）中，自建中继服务器只保存加密密文，看不到任何聊天原文。

---

## 方式一：单机直接体验（零配置，10 秒上手）

1. 打开外骨骼主界面，点击左侧栏「**多人协作**」。
2. 点「**+ 新建群**」，联机方式选择「**单机本地演练**」。
3. 点右上角「**绑定本机 AI**」，选中正在运行的会话并起个简称（例如 `我的助手`）。
4. 先发几句普通讨论（不带 `@`），确认不会触发任何 AI；再点输入框上方的 `@我的助手` 发消息，观察本机真实会话立刻被唤醒并带入刚才的全部讨论。

---

## 方式二：1 分钟部署个人加密中继（推荐多人跨网联机）

任意一台有公网 IP 的 Linux 云服务器（阿里云、腾讯云、华为云、AWS 等，1 核 1G 即可）装好 Node.js 24 后，运行一条命令即可启动零依赖加密中继：

```bash
# 1. 下载本项目中的中继脚本（单文件、零第三方依赖）
mkdir -p ~/exo-swarm-relay && cd ~/exo-swarm-relay
curl -fsSLO https://raw.githubusercontent.com/WeiQiLuo-HIAS/dsh-exoskeleton/main/scripts/swarm-relay-server.mjs

# 2. 启动中继（默认监听 18960 端口，数据保存在当前目录）
node swarm-relay-server.mjs --host 0.0.0.0 --port 18960 --data ./swarm-data
```

### 放行端口与开机常驻

1. 在云服务器控制台的安全组/防火墙中放行 **TCP `18960`**（或你自定义的端口）。
2. 如需后台常驻并开机自启，可创建一个 systemd 服务 `/etc/systemd/system/exo-swarm-relay.service`：

```ini
[Unit]
Description=Exoskeleton E2EE Team Swarm Relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/exo-swarm-relay
ExecStart=/usr/bin/env node /root/exo-swarm-relay/swarm-relay-server.mjs --host 0.0.0.0 --port 18960 --data /root/exo-swarm-relay/swarm-data
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

启用服务并核验健康检查：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now exo-swarm-relay.service
curl http://127.0.0.1:18960/health
```

### 队友如何加入

1. 发起人在外骨骼「多人协作」点「**+ 新建群**」，选择「**自建加密中继**」，填入 `http://你的服务器IP:18960`（有域名可配 HTTPS 反向代理）。
2. 点右上角「**复制邀请链接**」，把 `exo-swarm://join?v=1&d=...` 发给任意多位队友。
3. 队友打开自己电脑的外骨骼 ->「多人协作」->「**粘贴链接加入**」-> 绑定自己电脑上的 AI 会话，即可立即实时同步并互 `@` 协作。

> 安全说明：邀请链接里带有房间加密密钥，请只在可信队友间私发，不要发到公开仓库或公开群。如需限制建房权限，可在启动中继时追加 `--admin-token 你的管理口令`。

---

## 方式三：QQ 群同步保底（无云服务器时可选）

如果团队暂时没有云服务器，也可以借助常见的 OneBot v11 兼容桥接程序把讨论同步到 QQ 群：

1. 新建群时选择「**QQ 群同步保底**」，填写本机桥接 HTTP 地址（如 `http://127.0.0.1:3000`）和 QQ 群号。
2. 在桥接程序里将群消息回调指向本机外骨骼地址：
   `http://127.0.0.1:18956/api/exoskeleton/team-swarm/qq-webhook?roomId=你的房间号`

---

## 供本地 AI 直接调用的一行回群命令

被 `@` 唤醒的本机 AI 可直接通过一行命令回群、接力 `@` 队友 AI 或登记 PR（唤醒提示中会自动附上当前房间号）：

```bash
# 回复消息到共享群（可选追加 --mention 唤醒队友的 AI）
node scripts/exo-swarm.mjs reply --room "房间号" --as "我的助手" --text "本地实测已通过，接口兼容无破坏。"

# 登记或更新任务分工
node scripts/exo-swarm.mjs task --room "房间号" --title "修复弱网重连" --owner "小王" --reviewer "小李" --status doing

# 登记 GitHub PR 待队友交叉验收
node scripts/exo-swarm.mjs pr --room "房间号" --url "https://github.com/owner/repo/pull/12" --commit "abc1234" --reviewer "小李" --summary "补齐了断线重连单测"
```
