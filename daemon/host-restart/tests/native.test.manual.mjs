// Opt-in standalone Windows exercise. No host actions or application paths are
// accepted from argv. Only the process born from the private temporary fixture
// can ever be registered. Its twin is a control for accidental name-based exits.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { recordFor, untilReady } from "../records.mjs";
import { acquireSingleInstanceGate } from "../../single-instance-gate.mjs";

assert.equal(process.platform, "win32");
const dir = mkdtempSync(join(tmpdir(), "exo-host-临时试验-"));
const ps = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const exe = join(dir, "ShellTest.exe");
const scripts = readFileSync(new URL("../windows.ps1", import.meta.url), "utf8");
const native = scripts.split("function Initialize-Native {")[1].split("function Read-Registration")[0];
const traces = [];
const invoke = (script, extra = {}) => execFileSync(ps, [
  "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "$ErrorActionPreference = 'Stop'\n" + script,
], { encoding: "utf8", windowsHide: true, timeout: 80000, env: { ...process.env, EXO_TEST_EXE: exe, ...extra } }).trim();

const mock = String.raw`
using System;
using System.IO;
using System.Windows.Forms;
class ShellTest : NativeWindow {
  static string tag;
  static string file;
  static void Log(string msg) { File.AppendAllText(file, msg + "\n"); }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x11) {
      Log("query");
      m.Result = tag == "reject" ? IntPtr.Zero : new IntPtr(1);
      return;
    }
    if (m.Msg == 0x16) {
      Log(m.WParam == IntPtr.Zero ? "cancel" : "end");
      m.Result = IntPtr.Zero;
      if (m.WParam != IntPtr.Zero) Application.ExitThread();
      return;
    }
    if (m.Msg == 0x10) { Log("close"); m.Result = IntPtr.Zero; return; }
    base.WndProc(ref m);
  }
  [STAThread] public static void Main(string[] args) {
    tag = args[0];
    file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, tag + ".txt");
    var window = new ShellTest();
    // Invisible top-level window. No foreground activation, no tray, no UI.
    window.CreateHandle(new CreateParams { Caption = "Exo " + tag, Style = 0 });
    var timer = new Timer { Interval = 100 };
    timer.Tick += delegate {
      if (File.Exists(file+".exit") || DateTime.UtcNow > File.GetCreationTimeUtc(file).AddSeconds(70))
        Application.ExitThread();
    };
    Log("ready");
    timer.Start();
    Application.Run();
    GC.KeepAlive(window);
    Log("done");
  }
}
`;
async function fixture(tag) {
  const file = join(dir, tag + ".txt");
  const child = spawn(exe, [tag], { cwd: dir, windowsHide: true, stdio: "ignore" });
  const row = { child, file, log: () => existsSync(file) ? readFileSync(file, "utf8").trim() : "" };
  traces.push(row);
  await untilReady(() => row.log().includes("ready"), 7000);
  return row;
}

async function exitTest() {
  invoke("Add-Type -OutputAssembly $env:EXO_TEST_EXE -OutputType WindowsApplication -ReferencedAssemblies 'System.Windows.Forms','System.Drawing' -TypeDefinition @'\n" + mock + "\n'@");
  const sibling = await fixture("other");
  for (const tag of ["accept", "reject"]) {
    const target = await fixture(tag);
    const result = invoke("function Initialize-Native {" + native + String.raw`
Initialize-Native
$proc = [Diagnostics.Process]::GetProcessById([int]$env:EXO_TEST_PID)
if ($proc.MainModule.FileName -ine $env:EXO_TEST_EXE -or $proc.HasExited) { throw 'fixture mismatch' }
$check = [ExoDesktop]::CheckOrExit($proc, $false)
if ($check -ne 0) { throw ("unexpected candidate list " + $check) }
[ExoDesktop]::CheckOrExit($proc, $true)
`, { EXO_TEST_PID: String(target.child.pid) });
    await sleep(350);
    console.log(tag, result, target.log().split("\n"), "sibling", sibling.log());
    assert.equal(sibling.log(), "ready");
    assert.equal(sibling.child.exitCode, null);
    if (tag === "accept") {
      assert.equal(result, "0");
      assert.match(target.log(), /query\nend/);
      assert.notEqual(target.child.exitCode, null);
    } else {
      assert.notEqual(result, "0");
      assert.match(target.log(), /query/);
      assert.doesNotMatch(target.log(), /\nend/);
      assert.equal(target.child.exitCode, null);
    }
  }
}

async function handoffTest() {
  const opts = { home: join(dir, "empty"), requestId: "offline-trial", host: "codex" };
  const record = recordFor(opts);
  record.create({ task: "isolated", threadId: "not-real", turnId: "not-real" });
  const from = JSON.stringify(new URL("../handoff.mjs", import.meta.url).href);
  const pid = Number(execFileSync(process.execPath, ["--input-type=module", "-e",
    "import {startHelper} from " + from + ";console.log(await startHelper(" + JSON.stringify(opts) + "))",
  ], { encoding: "utf8", windowsHide: true, env: { ...process.env, EXOSKELETON_HOME: opts.home } }));
  assert.ok(pid > 0);
  await untilReady(() => record.read().phase === "ready");
  assert.equal(record.read().workerPid, pid);
  assert.equal(record.read().closeRequestedAt, undefined);
  // Launcher has exited. The helper still requires the separate approval.
  const code = await acquireSingleInstanceGate({ exoHome: record.root }).catch(err => err.code);
  assert.equal(code, "EEXOSKELETON_ALREADY_RUNNING");
  record.approve(pid);
  const done = await untilReady(() => record.read().finishedAt && record.read());
  assert.equal(done.phase, "stopped");
  assert.equal(done.closeRequestedAt, undefined);
  assert.match(done.reason, /未接通/);
  console.log("caller exited, worker survived, concurrent take-over refused, no host -> stopped");
}

try {
  await handoffTest();
  await exitTest();
} finally {
  for (const row of traces) writeFileSync(row.file + ".exit", "");
  await untilReady(() => traces.every(t => t.child.exitCode !== null), 5500);
  rmSync(dir, { force: true, recursive: true, maxRetries: 2 });
}
