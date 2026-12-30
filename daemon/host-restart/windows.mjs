import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { win32 } from "node:path";

const APP_ID = "OpenAI.Codex_2p2nqsd0c76g0!App";
const ROLES = ["desktop", "bridge", "backend"];
const STATE_FIELDS = ["oldDesktopAlive", "oldBridgeAlive", "oldBackendAlive", "replacementPresent"];
const MIN_IDLE_MS = 5_000;
const isPid = value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
const fail = message => { throw new Error(message); };

function bridgeInput(meta) {
  const { pid, codexPid, codexBin } = meta ?? {};
  if (!isPid(pid) || !isPid(codexPid) || pid === codexPid ||
      typeof codexBin !== "string" || !/^[A-Za-z]:[\\/]/.test(codexBin) ||
      /[\0\r\n]/.test(codexBin) || win32.basename(codexBin).toLowerCase() !== "codex.exe") {
    fail("无法确认已认证的 Codex 桥与后台程序。");
  }
  // Forward only these fields. Bridge records can contain private authentication data.
  return { bridgePid: pid, backendPid: codexPid, codexBin };
}

function identity(value) {
  if (value?.appId !== APP_ID) fail("Codex 桌面应用的注册标识不一致。");
  const out = { appId: APP_ID };
  const ids = new Set();
  let previous = 0;
  for (const role of ROLES) {
    const pid = value[role + "Pid"];
    const start = value[role + "StartedAt"];
    if (!isPid(pid) || ids.has(pid) || !Number.isSafeInteger(start) || start <= 0 || start < previous) {
      fail("Codex 桌面、桥或后台的进程身份不完整，已停止。");
    }
    ids.add(pid);
    previous = start;
    out[role + "Pid"] = pid;
    out[role + "StartedAt"] = start;
  }
  return out;
}

function snapshot(value) {
  const id = identity(value);
  if (!Number.isSafeInteger(value.idleMs) || value.idleMs < 0 || typeof value.windowReady !== "boolean") {
    fail("无法核实 Windows 输入或窗口状态。");
  }
  return { ...id, idleMs: value.idleMs, windowReady: value.windowReady };
}

async function invokeWindows(action, data, confirm) {
  if (process.platform !== "win32" || !/^[A-Za-z]:[\\/]/.test(process.env.SystemRoot ?? "")) {
    fail("此操作需要本机 Windows 桌面会话。");
  }
  const executable = win32.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // Pass the fixed script as Unicode. All data goes over UTF-8 stdin, never into PowerShell source.
  const script = (await readFile(new URL("./windows.ps1", import.meta.url), "utf8")).replace(/^\uFEFF/, "");
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script];
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: action === "close" ? 75000 : 15000,
    });
    const unknown = action === "close" || action === "launch";
    const failed = () => reject(new Error(unknown
      ? "Windows 操作结果未确认，请核对进程状态，勿重复发送。"
      : "Windows 未能完成 Codex 进程核对。"));
    let out = "";
    let overflow = false, challenged = false;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      if (out.length + chunk.length > 4096) overflow = true;
      else out += chunk;
      // The native helper has now pinned the exact window and processes.
      // Query the live threads here, not seconds earlier while WinPS is loading.
      if (confirm && !challenged && out.startsWith("ready\n")) {
        out = out.slice(6);
        challenged = true;
        Promise.resolve().then(confirm).then(() => child.stdin.end("close\n"), err => {
          child.stdin.end();
          reject(err);
        });
      }
    });
    child.once("error", failed);
    child.stdin.once("error", failed);
    child.once("close", code => {
      if (overflow || code !== 0) return failed();
      let reply;
      try { reply = JSON.parse(out.replace(/^\uFEFF/, "")); } catch { return failed(); }
      if (reply?.ok === true) return resolve(reply.result);
      if (reply?.ok === false && typeof reply.error === "string") return reject(new Error(reply.error));
      failed();
    });
    child.stdin.write(JSON.stringify({ action, data }) + "\n", "utf8");
    if (!confirm) child.stdin.end();
  });
}

// A driver owns its one-shot decisions. A timeout never authorizes a second close or launch.
export function createWindowsDriver(invoke) {
  const closing = new Set();
  const launching = new Set();

  async function inspectWindows(meta) {
    const input = bridgeInput(meta);
    const actual = snapshot(await invoke("inspect", input));
    if (actual.bridgePid !== input.bridgePid || actual.backendPid !== input.backendPid) {
      fail("Codex 进程与已认证的桥不匹配。");
    }
    return actual;
  }

  async function closeWindows(expected, confirm) {
    const id = identity(expected);
    const key = id.desktopPid + "/" + id.desktopStartedAt;
    const fresh = snapshot(await invoke("verify", id));
    if (Object.keys(id).some(k => id[k] !== fresh[k])) fail("Codex 进程身份已经变化，取消关闭。");
    if (!fresh.windowReady) fail("没有可正常关闭的 Codex 主窗口，可能已驻留托盘。");
    if (fresh.idleMs < MIN_IDLE_MS) fail("近 5 秒有键鼠输入，取消关闭 Codex。");
    if (closing.has(key)) fail("已经请求过关闭此 Codex 实例，请先核对进程状态。");
    closing.add(key);
    // PowerShell rechecks identity, input and window count immediately before the single request.
    if (typeof confirm !== "function") fail("没有会话空闲复查，未请求关闭。");
    const result = await invoke("close", id, confirm);
    if (result?.requested !== true) fail("未确认 Codex 已收到关闭请求，请核对状态。");
    return { requested: true };
  }

  async function windowsState(expected) {
    const value = await invoke("state", identity(expected));
    if (STATE_FIELDS.some(k => typeof value?.[k] !== "boolean")) fail("无法确认旧进程是否已全部退出。");
    return Object.fromEntries(STATE_FIELDS.map(k => [k, value[k]]));
  }

  async function launchWindows(expected, _threadId) {
    const id = identity(expected);
    const key = id.desktopPid + "/" + id.desktopStartedAt;
    const state = await windowsState(id);
    if (state.replacementPresent) return { launched: false, replacementPresent: true };
    if (state.oldDesktopAlive || state.oldBridgeAlive || state.oldBackendAlive) {
      fail("旧 Codex 桌面、桥或后台尚未退出，取消启动。");
    }
    if (launching.has(key)) fail("已经请求过重新打开 Codex，请核对新后台。");
    launching.add(key);
    // The original conversation is verified separately through the new bridge.
    const result = await invoke("launch", id);
    if (result?.launched === false && result.replacementPresent === true) {
      return { launched: false, replacementPresent: true };
    }
    if (result?.launched !== true || result.replacementPresent !== false) {
      fail("未确认 Windows 已受理打开 Codex 的请求，请核对状态。");
    }
    return { launched: true, replacementPresent: false };
  }
  return { inspectWindows, closeWindows, windowsState, launchWindows };
}

export const { inspectWindows, closeWindows, windowsState, launchWindows } = createWindowsDriver(invokeWindows);
