#!/usr/bin/env node
/**
 * Exoskeleton L3 zero-dependency CLI (`bin/exo.mjs`). Strictly <= 180 LOC.
 * Discovers the running standalone core daemon via `runtime.json`, probes `/health`,
 * and dispatches status / memory / bus / pair subcommands cleanly.
 */
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

function parseArgs(argv) {
  const pos = [], flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === "-h" || t === "--help") { flags.help = true; continue; }
    if (t === "--json" || t === "--dry-run" || t === "--idempotent" || t === "--read-only" || t === "--send-once") { flags[t.slice(2)] = true; continue; }
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      const key = t.slice(2, eq < 0 ? undefined : eq);
      if (["memory", "ticket"].includes(pos[0]) && Object.hasOwn(flags, key)) { flags[key] = null; continue; }
      if (eq >= 0) flags[key] = t.slice(eq + 1);
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) flags[key] = argv[++i];
      else if (["memory", "ticket"].includes(pos[0])) flags[key] = null;
      else if (pos[0] === "usb" || ["--project", "--ticket", "--device-port"].includes(t)) throw new Error(t + " 缺少参数。");
      continue;
    }
    pos.push(t);
  }
  return { pos, flags };
}

function resolveRuntimeFile(flags) {
  if (flags["runtime-file"]) return resolve(flags["runtime-file"]);
  if (process.env.EXOSKELETON_RUNTIME_FILE?.trim()) return resolve(process.env.EXOSKELETON_RUNTIME_FILE.trim());
  const home = flags.home ? resolve(flags.home) : (process.env.EXOSKELETON_HOME?.trim() ? resolve(process.env.EXOSKELETON_HOME.trim()) : join(homedir(), ".exoskeleton"));
  return join(home, "runtime.json");
}

function requestJson(urlStr, { method = "GET", body, timeoutMs = 15000 } = {}) {
  return new Promise((ok, fail) => {
    const u = new URL(urlStr);
    const data = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const req = http.request({
      hostname: u.hostname, port: u.port || 80, path: `${u.pathname}${u.search}`, method,
      headers: { accept: "application/json", ...(data ? { "content-type": "application/json; charset=utf-8", "content-length": String(data.byteLength) } : {}) },
    }, (res) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { raw += c; });
      res.on("end", () => {
        let parsed = {};
        try { parsed = raw.trim() ? JSON.parse(raw) : {}; } catch { parsed = { rawText: raw }; }
        if ((res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300) ok(parsed);
        else fail(new Error(String(parsed?.error || `HTTP ${res.statusCode}`)));
      });
    });
    const timer = setTimeout(() => { req.destroy(); fail(new Error(`请求超时（${timeoutMs}ms）`)); }, timeoutMs);
    timer.unref?.();
    req.on("error", fail);
    if (data) req.write(data);
    req.end();
  });
}

async function discoverDaemon(flags) {
  const file = resolveRuntimeFile(flags);
  if (!existsSync(file)) throw new Error(`未发现运行中的外骨骼中枢（${file} 不存在）。请先运行 npm run daemon 启动中枢。`);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const origin = String(raw?.origin || "").trim().replace(/\/+$/, "");
  if (!origin) throw new Error("runtime.json 缺少有效的本机中枢地址。");
  const health = await requestJson(`${origin}/health`, { timeoutMs: 1200 });
  if (!health?.ok) throw new Error("本机外骨骼中枢探活未通过。");
  return { origin, apiBase: `${origin}/api/workbench-v2`, health, runtimeFile: file };
}

function printHelp() {
  console.log([
    "用法：exo <命令> [参数] [--json] [--runtime-file <路径>]",
    "  exo usb [--seconds 900] [--device-port 8955] [--read-only]  临时连接已配对的 USB 手机，Ctrl+C 断开。只读模式只查连接和助手列表",
    "  exo usb --project <绝对目录> --ticket T-0001 [--device-port 8955] [--send-once]  手机跟进原会话，默认只读。允许发一封会请求插入原会话并触发反重力订阅。",
    "  exo status                      查看本机外骨骼中枢与在线宿主状态",
    "  exo ticket T-0001 --workspace <项目绝对目录>  查看工单原文、交付和验收结果",
    "  exo host restart codex          预检 Windows Codex 重启条件，默认只查。加 --help 看一次重启与原会话回验",
    "  exo host status codex --request-id <原号>  回查已交接的任务，不重启",
    "  exo memory catalog | sources    查看资料库和只读知识源，加 --source <编号> 看文件",
    "  exo memory search <关键词>      用 --source <编号> 限定资料库，加 --topK 1 只看首条",
    "  exo memory tree | read <路径>   看目录或读原文，运行 exo memory --help 查看按行读取用法",
    "  exo bus directory               查看整机可借能力与生态指引",
    "  exo bus borrow <能力> [选项]    向在线宿主或工具薄桥借力（--host/--task/--action/--args/--dry-run/--idempotent）",
    "  exo pair                        生成并显示 6 位连接码与 exo://pair 配对链接",
  ].join("\n"));
}

async function main() {
  if (process.argv[2] === "host") {
    const { runHostCli } = await import("../daemon/host-restart/cli.mjs");
    return runHostCli(process.argv.slice(3));
  }
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (pos[0] === "ticket") {
    const { runTicketCli } = await import("./ticket.mjs");
    return runTicketCli(pos.slice(1), flags, { discoverDaemon, requestJson });
  }
  if (pos[0] === "memory") {
    const { runMemoryCli } = await import("./memory.mjs");
    return runMemoryCli(pos.slice(1), flags, { discoverDaemon, requestJson });
  }
  if (flags.help || pos.length === 0) { printHelp(); return; }
  const out = (obj, txt) => console.log(flags.json ? JSON.stringify(obj, null, 2) : txt);
  const { origin, apiBase, health } = await discoverDaemon(flags);
  const [cmd, sub, ...rest] = pos;

  if (cmd === "usb") {
    const { runMobileUsb, usbOptions } = await import("../daemon/mobile-usb.mjs");
    if (sub) throw new Error("请用 exo usb --help 核对参数。");
    const opts = usbOptions(flags);
    const readOnly = opts.readOnly;
    const project = opts.workspaceDir ? await (await import("../daemon/usb-project.mjs"))
      .createUsbProject({ origin, workspaceDir: opts.workspaceDir, ticketId: opts.ticketId, sendOnce: opts.sendOnce }) : null;
    if (opts.workspaceDir && typeof project !== "function") throw new Error("未能加载指定项目，请核对工单。");
    const entry = project ? "跟进项目" : "只测 USB";
    const scope = project ? (opts.ticketId + (readOnly ? " · 只读" : " · 可发一封，触发反重力订阅")) : "";
    const stats = await runMobileUsb({
      origin, ...opts, project,
      started: port => { if (!flags.json) console.log("临时 USB 连接已就绪，手机端口 " + port + "。" + scope + "\n在 ShellMind 的“我的电脑”点“" + entry + "”。Ctrl+C 可断开。"); },
    });
    const connected = stats.verified > 0 || stats.streams > 0;
    out({ ok: connected, readOnly, ...stats }, connected ? "已确认手机通过身份验证，本次 USB 通道已关闭。"
      : stats.rejected ? "手机配对校验未通过，本次通道已关闭。" : "本次通道已关闭，未收到 ShellMind 的连接确认。");
    return;
  }
  if (cmd === "status") {
    const [caps, mob] = await Promise.all([requestJson(`${apiBase}/capabilities`), requestJson(`${origin}/api/exoskeleton/mobile/status`).catch(() => ({}))]);
    const shells = (caps.connectedShells || []).map((s) => `${s.hostName || s.hostId}(${s.callable ? "可直连" : "在线"})`).join("、") || "无";
    out({ ok: true, health, capabilities: caps, mobile: mob }, [
      `外骨骼中枢在线 · 版本 ${health.version || ""} · 端口 ${health.port} · PID ${health.pid}`,
      `独立网页：${origin}/`, `已接入宿主：${shells}`, `待确认事项：${Array.isArray(mob.questions) ? mob.questions.length : 0} 项`,
    ].join("\n"));
    return;
  }
  if (cmd === "bus" && sub === "directory") {
    const res = await requestJson(`${apiBase}/capabilities/directory`);
    const hosts = (res.hosts || []).map((h) => `- ${h.hostName || h.hostId} (${h.hostId}): ${h.callable ? "可借力" : "仅在线"}`).join("\n") || "- 暂无在线宿主";
    const caps = (res.borrowable || []).map((b) => `- ${b.capability}: ${(b.providers || []).map((p) => p.hostId).join("、")}`).join("\n") || "- 暂无可借外部能力";
    out(res, `在线宿主：\n${hosts}\n可借能力：\n${caps}`);
    return;
  }
  if (cmd === "bus" && sub === "borrow") {
    const capability = rest[0] || "", targetHostId = String(flags.host || "").trim();
    if (!capability && !targetHostId) throw new Error("用法：exo bus borrow <能力ID> [--host <宿主ID>] [--task <内容>] [--action <动作>]");
    const res = await requestJson(`${apiBase}/bus/borrow`, {
      method: "POST",
      body: {
        ...(capability ? { capability } : {}), ...(targetHostId ? { targetHostId } : {}),
        ...(flags.task ? { task: flags.task } : {}), ...(flags.action ? { action: flags.action } : {}),
        ...(flags.args ? { args: JSON.parse(flags.args) } : {}), ...(flags["dry-run"] ? { dryRun: true } : {}),
        ...(flags.idempotent ? { idempotent: true } : {}), fromHost: "exo-cli",
      },
    });
    out(res, res.reply || res.message || res.error || JSON.stringify(res));
    if (!res.ok) process.exitCode = 1;
    return;
  }
  if (cmd === "pair") {
    const res = await requestJson(`${apiBase}/mobile/pair-uri`);
    out(res, [`6 位连接码：${res.pairCode || "------"}`, `配对链接：${res.pairUri || ""}`, `本机 USB 地址：${res.usbUrl || ""}`, `局域网地址：${(res.lanUrls || []).join(" / ") || "无"}`].join("\n"));
    return;
  }
  throw new Error(`未知命令：${pos.join(" ")}。运行 exo --help 查看可用命令。`);
}

main().catch((err) => { console.error(`exo 执行失败：${err instanceof Error ? err.message : String(err)}`); process.exit(1); });
