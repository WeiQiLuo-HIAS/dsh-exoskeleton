// Explicit local recovery. Never reads a business request or invokes the UI.
import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { isPidAlive } from "../core/shared-runtime.mjs";

const timeout = 4000;
const localHosts = new Set(["127.0.0.1", "::1", "localhost"]);

function fail(reason, message) {
  throw Object.assign(new Error(message), { reason });
}

function localOrigin(origin) {
  let url;
  try { url = new URL(origin); } catch { /* invalid */ }
  if (!url || url.protocol !== "http:" || url.origin !== origin ||
      !localHosts.has(url.hostname.replace(/^\[|\]$/g, ""))) {
    fail("invalid_origin", "运行地址须为本机回环地址。请核对原运行文件。");
  }
  return url;
}

function checkRecord(record) {
  if (!record || !Number.isSafeInteger(record.pid) || record.pid <= 0) {
    fail("invalid_runtime", "原运行记录缺失或无效。请核实服务配置，未覆盖记录。");
  }
  const url = localOrigin(record.origin);
  const port = Number(url.port || 80);
  if (!port || (record.port !== undefined && record.port !== port)) {
    fail("invalid_runtime", "运行记录的端口不一致。请先核实。");
  }
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port };
}

function confirm(info, health, disk) {
  checkRecord(disk);
  if (!health || health.ok !== true || !isPidAlive(disk.pid) ||
      [health, info].some(row => row.pid !== disk.pid || row.origin !== disk.origin)) {
    fail("unverified", "健康响应和运行记录未能核对一致。请稍后只读复查，勿强制重启。");
  }
  return { ok: true, state: info.reused ? "reused" : "started", pid: disk.pid, origin: disk.origin };
}

async function recover({ ensureExoskeletonDaemon, probeDaemonHealth, readRuntimeInfo, resolveRuntimeFilePath }) {
  const homeDir = process.env.EXOSKELETON_HOME?.trim() || undefined;
  const runtimeFilePath = resolveRuntimeFilePath({
    homeDir, runtimeFilePath: process.env.EXOSKELETON_RUNTIME_FILE,
  });
  const host = process.env.EXOSKELETON_HOST?.trim() || "127.0.0.1";
  if (!localHosts.has(host)) fail("invalid_origin", "后台恢复仅支持本机回环地址。");
  const options = { homeDir, gateHome: homeDir, runtimeFilePath, host, checkOrigin: localOrigin,
    startTimeoutMs: 45000, staleLockMs: 50000, healthTimeoutMs: timeout };
  const read = () => readRuntimeInfo({ runtimeFilePath, requireOrigin: true });
  if (existsSync(runtimeFilePath)) {
    const prior = read();
    Object.assign(options, checkRecord(prior));
    let refused = false;
    const health = await probeDaemonHealth(prior.origin, timeout, (err) => { refused = err.code === "ECONNREFUSED"; });
    if (health) return confirm({ ...prior, reused: true }, health, read());
    if (isPidAlive(prior.pid) || !refused) {
      fail("not_ready", "原进程仍存在或未确认端口已关闭。请稍后只读复查，未另启中枢。");
    }
    const workspace = prior.activeWorkspaceDir;
    if (workspace !== undefined && workspace !== null) {
      if (typeof workspace !== "string" || !isAbsolute(workspace) || /^[\\/]{2}/.test(workspace) ||
          !statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
        fail("missing_workspace", "原活动项目不可用，未切换到其他目录。请核实项目位置。");
      }
      options.workspaceDir = resolve(workspace);
    }
  }

  const info = await ensureExoskeletonDaemon(options);
  localOrigin(info.origin);
  const health = await probeDaemonHealth(info.origin, timeout);
  return confirm(info, health, read());
}

export async function runEnsureCommand(api) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log("在外骨骼源码根目录运行 node daemon/ensure-daemon.mjs，启动或复用本机后台中枢。"
      + "不重放原操作。若正在维护请等待结束。成功后用原会话只读核对原编号。");
    return;
  }
  try {
    if (args.length) fail("usage", "恢复命令不需要参数。请用 --help 查看说明。");
    console.log(JSON.stringify(await recover(api)));
  } catch (error) {
    const early = error.code === "DAEMON_EARLY_EXIT";
    const reason = error.reason || (early ? "early_exit" : "startup_failed");
    const message = error.reason ? error.message :
      early ? "中枢在启动完成前已退出。请核实本机环境或维护状态。" : "未确认中枢已就绪。请核实本机环境，勿重发业务。";
    console.error(JSON.stringify({ ok: false, reason, message,
      ...(early ? { exitCode: error.exitCode, signal: error.signal } : {}) }));
    process.exitCode = 1;
  }
}
