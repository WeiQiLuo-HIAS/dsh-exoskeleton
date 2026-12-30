import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { readStatus, recordFor, untilReady } from "./records.mjs";
import { preflight } from "./restart.mjs";

// A detached console alone can still die with the desktop's Windows Job.
// Ask the local Windows process provider to start one fixed Node entry point
// in this login session. No elevated token, task, service or recurring trigger.
const start = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$setup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [UInt16]0 }
$line = '"' + $env:EXO_NODE_FILE + '" "' + $env:EXO_WORKER_FILE + '" ' + $env:EXO_WORKER_ARGS
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = $line
    CurrentDirectory = [IO.Path]::GetDirectoryName($env:EXO_WORKER_FILE)
    ProcessStartupInformation = $setup
}
if ($result.ReturnValue -ne 0 -or !$result.ProcessId) { exit 1 }
$child = Get-Process -Id $result.ProcessId -ErrorAction Stop
if ($child.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { exit 2 }
[Console]::Out.WriteLine($child.Id)
`;

export function startHelper({ home, host, requestId }) {
  if (process.platform !== "win32") throw new Error("需要 Windows 桌面端。");
  const file = fileURLToPath(new URL("./worker.mjs", import.meta.url));
  const args = Buffer.from(JSON.stringify({ home, host, requestId })).toString("base64url");
  const ps = win32.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  return new Promise((resolve, reject) => {
    execFile(ps, ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", start], {
      env: { ...process.env, EXO_NODE_FILE: process.execPath, EXO_WORKER_FILE: file, EXO_WORKER_ARGS: args },
      timeout: 15000, windowsHide: true, shell: false,
    }, (err, stdout) => {
      const pid = Number(stdout.trim());
      if (err || !Number.isSafeInteger(pid) || pid <= 0) return reject(new Error("Windows 未确认独立接手进程，未允许关窗。"));
      resolve(pid);
    });
  });
}

export async function requestRestart(adapter, options, startWorker = startHelper) {
  const { home, host, requestId, threadId, task } = options;
  if (!threadId) throw new Error("请从要恢复的 Codex 桌面原会话交接。");
  const record = recordFor(options);
  const existing = record.read();
  if (existing) {
    if (existing.threadId !== threadId || existing.task !== task) throw new Error("这个原号已有其他任务记录，请先回查。");
    return { ...await readStatus(options), replay: true };
  }
  if (!task?.trim() || task.length > 1000) throw new Error("请用 --task 简短记录原会话重开后的任务，勿填凭证。");
  const { ready, before, activity, reason } = await preflight(adapter, threadId);
  if (!ready || activity.threadId !== threadId || !activity.turnId) throw new Error(reason + " 未安排重启。");
  const job = record.create({
    task, threadId, turnId: activity.turnId, workspaceDir: activity.cwd,
    before, loadedCount: activity.loaded,
  });
  let approved = false;
  try {
    const pid = await startWorker({ home, host, requestId });
    const result = await untilReady(() => {
      const current = record.read();
      if (current.finishedAt) return current;
      if (current.phase !== "ready") return null;
      if (current.workerPid !== pid) throw new Error("接手身份不一致，未允许关窗。");
      return current;
    });
    if (result.finishedAt) return result;
    record.approve(pid);
    approved = true;
    return await untilReady(() => {
      const current = record.read();
      return current.phase !== "ready" && current;
    }, 5000);
  } catch (err) {
    if (!approved && record.read()?.phase === "preparing") {
      record.update(job, { ok: false, phase: "stopped", reason: err.message, finishedAt: Date.now() });
    }
    throw err;
  }
}
