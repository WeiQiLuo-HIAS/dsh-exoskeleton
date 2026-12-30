import { homedir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { adapterFor } from "./codex.mjs";
import { requestRestart } from "./handoff.mjs";
import { preflight } from "./restart.mjs";
import { readStatus } from "./records.mjs";

const help = [
  "外骨骼 · Windows Codex 桌面重启与回验",
  "在要恢复的 Codex 桌面原会话中运行。仓库中用 node bin/exo.mjs 代替 exo。",
  "  exo host restart codex                         只读预检，可加 --dry-run 或 --json",
  "  exo host restart codex --execute --request-id <原号> --task \"待续任务\"",
  "  exo host status codex --request-id <同一原号>  查进度和结果，桌面未开时也能查",
  "仅由获准的发起人执行一次。交接后请正常结束当前回合，不要等自己的重启或持续查询。",
  "其他会话忙、出现新任务或无法确认时会停止。不会强杀、改代理或重复拉起。",
  "由 Windows 只向已核实的 Codex 主进程请求正常退出。应用拒绝时会停止。",
  "重开后只向原会话发送一条验真请求，分开核对新后台、独立网络握手和模型回复。",
].join("\n");

const phases = {
  preparing: "正在保存交接", ready: "正在核对接手进程", accepted: "已接手",
  waiting_idle: "正等原回合完成和键鼠空闲", closing: "已准备正常关闭", waiting_exit: "正在等旧后台退出",
  opening: "已确认旧后台退出", waiting_backend: "正在等新后台", network: "正在核验网络",
  response: "正在原会话核实回复", verified: "重开和三项回验均已完成", incomplete: "回验未全部通过", stopped: "已停止",
};

export function describe(result) {
  if (result.dryRun) {
    const { before, activity, ready, reason } = result;
    const counts = "已核对 " + activity.loaded + " 个会话和子助手。";
    const caller = activity.callerActive ? "发起回合仍在运行，交接成功后需要正常结束。" : "";
    const idle = before.idleMs < 5000 ? "执行时会等键鼠空闲 5 秒。" : "";
    return ["仅预检，未安排重启。", counts + (ready ? "可以交接。" : reason), caller + idle,
      "Windows 已核对只影响一个 Codex 桌面主进程。"].filter(Boolean).join("\n");
  }
  const lines = [(result.replay ? "此原号已登记，只回读。" : "") + phases[result.phase] + "。", result.reason];
  if (result.acceptedAt && !result.finishedAt && !result.closeRequestedAt) {
    lines.push("请现在结束发起回合，不要在本轮等待。");
  }
  if (result.closeRequestedAt || result.finishedAt) {
    const value = v => v === true ? "已确认" : v === false ? "未通过" : "未确认";
    lines.push("新后台 " + value(result.backendChanged),
      "独立长连接握手 " + (result.network?.ok ? "HTTP 101" : value(result.network?.ok)),
      "原会话恢复 " + value(result.response?.threadRestored) + "，收到模型正文 " + value(result.response?.ok));
  }
  lines.push("按原号查回执  exo host status codex --request-id " + result.requestId);
  return lines.filter(Boolean).join("\n");
}

export async function hostCommand(argv, env = process.env) {
  const { values: flags, positionals: args } = parseArgs({ args: argv, allowPositionals: true, options: {
    help: { type: "boolean", short: "h" }, json: { type: "boolean" }, execute: { type: "boolean" },
    "dry-run": { type: "boolean" }, "request-id": { type: "string" }, task: { type: "string" },
  } });
  if (flags.help || !args.length) return { help };
  const [op, host] = args;
  if (args.length !== 2 || !["status", "restart"].includes(op)) throw new Error("请用 exo host --help 核对操作和宿主。");
  const home = resolve(env.EXOSKELETON_HOME?.trim() || resolve(homedir(), ".exoskeleton"));
  const requestId = flags["request-id"], threadId = env.CODEX_THREAD_ID?.trim();
  if (op === "status") {
    if (flags.execute || flags.task || flags["dry-run"]) throw new Error("查询仅需原号。");
    return readStatus({ home, host, requestId });
  }
  const adapter = adapterFor(host, home);
  if (flags.execute && flags["dry-run"]) throw new Error("不能同时预检和执行，未安排重启。");
  if (!flags.execute) return { dryRun: true, host, ...await preflight(adapter, threadId) };
  return requestRestart(adapter, { home, host, requestId, threadId, task: flags.task?.trim() });
}

export async function runHostCli(argv) {
  const json = argv.includes("--json");
  try {
    const result = await hostCommand(argv);
    console.log(result.help || (json ? JSON.stringify(result, null, 2) : describe(result)));
    if (result.ok === false) process.exitCode = 1;
  } catch (err) {
    if (!json) throw err;
    console.log(JSON.stringify({ ok: false, error: err.message }));
    process.exitCode = 1;
  }
}
