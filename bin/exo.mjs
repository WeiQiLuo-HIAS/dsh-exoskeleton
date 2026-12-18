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
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === "-h" || t === "--help") { flags.help = true; continue; }
    if (t === "--json" || t === "--dry-run" || t === "--idempotent") { flags[t.slice(2)] = true; continue; }
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      if (eq >= 0) flags[t.slice(2, eq)] = t.slice(eq + 1);
      else if (argv[i + 1] !== undefined) flags[t.slice(2)] = argv[++i];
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
  return { origin, apiBase: `${origin}/api/workbench-v2`, health };
}

function printHelp() {
  console.log([
    "用法：exo <命令> [参数] [--json] [--runtime-file <路径>]",
    "  exo status                      查看本机外骨骼中枢与在线宿主状态",
    "  exo memory search <关键词>      在本地三轨记忆中检索线索卡",
    "  exo memory tree                 查看本地记忆目录树",
    "  exo bus directory               查看整机可借能力与生态指引",
    "  exo bus borrow <能力> [选项]    向在线宿主或工具薄桥借力（--host/--task/--action/--args/--dry-run/--idempotent）",
    "  exo pair                        生成并显示 6 位连接码与 exo://pair 配对链接",
  ].join("\n"));
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (flags.help || pos.length === 0) { printHelp(); return; }
  const out = (obj, txt) => console.log(flags.json ? JSON.stringify(obj, null, 2) : txt);
  const { origin, apiBase, health } = await discoverDaemon(flags);
  const [cmd, sub, ...rest] = pos;

  if (cmd === "status") {
    const [caps, mob] = await Promise.all([requestJson(`${apiBase}/capabilities`), requestJson(`${origin}/api/exoskeleton/mobile/status`).catch(() => ({}))]);
    const shells = (caps.connectedShells || []).map((s) => `${s.hostName || s.hostId}(${s.callable ? "可直连" : "在线"})`).join("、") || "无";
    out({ ok: true, health, capabilities: caps, mobile: mob }, [
      `外骨骼中枢在线 · 版本 ${health.version || ""} · 端口 ${health.port} · PID ${health.pid}`,
      `独立网页：${origin}/`, `已接入宿主：${shells}`, `待确认事项：${Array.isArray(mob.questions) ? mob.questions.length : 0} 项`,
    ].join("\n"));
    return;
  }
  if (cmd === "memory" && sub === "search") {
    const query = rest.join(" ").trim();
    if (!query) throw new Error("请提供检索关键词：exo memory search <关键词>");
    const res = await requestJson(`${origin}/api/exoskeleton/memory/search`, { method: "POST", body: { query, topK: Number(flags.topK) || 8 } });
    const lines = res.abstained ? [`检索「${query}」无可靠命中。`] : [`检索「${query}」命中 ${res.count} 条：`, ...(res.hits || []).map((h, i) => `${i + 1}. [${h.path}:${h.lineStart}-${h.lineEnd}] ${h.title || ""} — ${String(h.snippet || "").slice(0, 90)}`)];
    out(res, lines.join("\n"));
    return;
  }
  if (cmd === "memory" && sub === "tree") {
    const res = await requestJson(`${origin}/api/exoskeleton/memory/tree`);
    out(res, `现行记忆文档 ${res.stats?.cortexDocCount ?? 0} 篇，事件记录 ${res.stats?.tapeEventCount ?? 0} 条。`);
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
