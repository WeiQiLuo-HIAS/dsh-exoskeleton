# 外骨骼（Exoskeleton）Antigravity 原生薄壳插件

本目录是外骨骼独立中枢在 Antigravity（反重力）中的官方标准原生插件薄壳，遵循 Antigravity Plugin 与 MCP Apps（SEP-1865）规范。

## 包含组件

- `plugin.json`：官方白名单插件清单，免配置自动启用。
- `assets/logo.svg`：单色高对比线性图标。
- `mcp_config.json`：注册轻量本地 MCP Server（`exoskeleton-shell_bridge`）。
- `server/mcp-server.mjs`：纯 Node ESM 零依赖薄桥，优先探测并复用 `~/.exoskeleton/runtime.json` 指向的单实例本地中枢；离线时自动静默拉起 `daemon/server.mjs`，并在启动/退出时自动完成宿主注册与注销。
- `ui/app.html`（源码在 `ui-src/`）：基于 `@modelcontextprotocol/ext-apps` 打包的单文件自包含 MCP App，支持右侧边栏（`aux_pane`）与左侧全局视图（`global`），自动贴合宿主亮暗主题。
- `skills/exoskeleton/SKILL.md`：反重力会话直连手机、我的记忆与预览的使用指引。

## 本地重建 UI（开发用）

```powershell
cd ui-src
npm install
node build.mjs
```

## 运行隔离集成测试

```powershell
node test/mcp-server.test.mjs
```
