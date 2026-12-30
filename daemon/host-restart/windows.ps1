# Loaded as Unicode by windows.mjs. Accept only JSON stdin and emit one JSON reply.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false)

function Deny([string]$Reason) { throw ("EXO: " + $Reason) }
function Start-Millis([datetime]$Date) { return [DateTimeOffset]::new($Date).ToUnixTimeMilliseconds() }

function Initialize-Native {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ExoDesktop {
    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint size; public uint time; }
    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref Input info);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr w);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    private delegate bool Visit(IntPtr w, IntPtr arg);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr arg);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    private static extern int GetApplicationUserModelId(IntPtr proc, ref uint size, StringBuilder id);

    public static string AppId(IntPtr proc) {
        uint n = 256;
        var buffer = new StringBuilder((int)n);
        return GetApplicationUserModelId(proc, ref n, buffer) == 0 ? buffer.ToString() : "";
    }
    public static long Idle() {
        Input info = new Input { size = (uint)Marshal.SizeOf(typeof(Input)) };
        if (!GetLastInputInfo(ref info)) return -1;
        return unchecked((uint)Environment.TickCount - info.time);
    }
    public static int Visible(int target, IntPtr main) {
        int count = 0;
        bool ready = false;
        if (!EnumWindows(delegate(IntPtr w, IntPtr arg) {
            uint owner;
            GetWindowThreadProcessId(w, out owner);
            if (owner == target && IsWindowVisible(w)) {
                count++;
                if (w == main && IsWindowEnabled(w)) ready = true;
            }
            return true;
        }, IntPtr.Zero)) return -1;
        return count == 1 && !ready ? 0 : count;
    }

    // Windows Restart Manager. Register exactly the verified process. Registering
    // a path here could also select editors, services or other users of that file.
    [StructLayout(LayoutKind.Sequential)]
    private struct UniqueProcess { public uint pid, low, high; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct ProcessInfo {
        public UniqueProcess key;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string app;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string service;
        public uint kind, status, session;
        public int restartable;
    }
    [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern uint RmStartSession(out uint h, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll")]
    static extern uint RmRegisterResources(uint h, uint files, IntPtr paths, uint count,
        [In] UniqueProcess[] apps, uint services, IntPtr names);
    [DllImport("rstrtmgr.dll")]
    static extern uint RmGetList(uint h, out uint needed, ref uint count, [In, Out] ProcessInfo[] list, out uint reboot);
    [DllImport("rstrtmgr.dll")]
    static extern uint RmShutdown(uint h, uint flags, IntPtr cb);
    [DllImport("rstrtmgr.dll")]
    static extern uint RmEndSession(uint h);

    public static uint CheckOrExit(System.Diagnostics.Process proc, bool exit) {
        uint h, needed, reboot, count = 1;
        long time = proc.StartTime.ToFileTimeUtc();
        UniqueProcess id = new UniqueProcess { pid = (uint)proc.Id, low = (uint)time, high = (uint)(time >> 32) };
        uint error = RmStartSession(out h, 0, new StringBuilder(33));
        if (error != 0) return error;
        try {
            error = RmRegisterResources(h, 0, IntPtr.Zero, 1, new[]{id}, 0, IntPtr.Zero);
            if (error != 0) return error;
            var found = new ProcessInfo[1];
            error = RmGetList(h, out needed, ref count, found, out reboot);
            if (error != 0) return error;
            var app = found[0];
            if (reboot != 0 || count != 1 || app.key.pid != id.pid || app.key.low != id.low ||
                app.key.high != id.high || app.session != proc.SessionId || app.kind > 2 ||
                !String.IsNullOrEmpty(app.service) || proc.HasExited) return 10001;
            // Zero flags, never RmForceShutdown. A refusal ends this attempt.
            return exit ? RmShutdown(h, 0, IntPtr.Zero) : 0;
        } finally { RmEndSession(h); }
    }

    [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IApplicationActivationManager {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,
            [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint processId);
    }
    public static void Launch(string id) {
        Type cls = Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"), true);
        var manager = (IApplicationActivationManager)Activator.CreateInstance(cls);
        uint processId;
        try { Marshal.ThrowExceptionForHR(manager.ActivateApplication(id, null, 0, out processId)); }
        finally { Marshal.ReleaseComObject(manager); }
    }
}
'@
}

function Read-Registration {
    $family = 'OpenAI.Codex_2p2nqsd0c76g0'
    $installed = @(Get-AppxPackage -Name 'OpenAI.Codex' | Where-Object { $_.PackageFamilyName -eq $family })
    if ($installed.Count -ne 1 -or $installed[0].Status -ne 'Ok') {
        Deny '本机无法唯一确认已注册的 Codex 桌面包。'
    }
    $dir = $installed[0].InstallLocation
    [xml]$manifest = [IO.File]::ReadAllText((Join-Path $dir 'AppxManifest.xml'))
    $entry = @($manifest.Package.Applications.Application | Where-Object { $_.Id -ceq 'App' })
    if ($entry.Count -ne 1 -or $entry[0].Executable -notmatch '^app[\\/](ChatGPT|Codex)\.exe$') {
        Deny 'Codex 桌面入口与注册包不一致。'
    }
    $path = [IO.Path]::GetFullPath((Join-Path $dir $entry[0].Executable))
    if (![IO.File]::Exists($path)) { Deny '找不到已注册的 Codex 桌面程序。' }
    return @{ id = $family + '!App'; exe = $path; name = [IO.Path]::GetFileName($path) }
}

function Read-Roots {
    $filter = "SessionId = $sessionNumber AND Name = '$($registration.name)'"
    $rows = Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId,CreationDate,ExecutablePath,CommandLine
    foreach ($row in $rows) {
        if (!$row.ExecutablePath) { Deny '无法辨认同名桌面进程，已停止。' }
        if ($row.ExecutablePath -ine $registration.exe) { continue }
        if (!$row.CommandLine) { Deny '无法区分 Codex 主进程和辅助进程。' }
        if ($row.CommandLine -match '(?:^|[\s"])--(?:type(?:=|\s)|open-skydive(?:[\s"]|$))') { continue }
        $row
    }
}

function Read-Part([int]$ProcessNumber, [string]$Name) {
    $line = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessNumber" -Property ProcessId,ParentProcessId,Name,CreationDate,ExecutablePath,CommandLine,SessionId
    if (!$line -or $line.SessionId -ne $sessionNumber -or $line.Name -ine $Name -or !$line.ExecutablePath -or !$line.CommandLine) {
        Deny 'Codex 进程链不完整或不在当前 Windows 登录会话中。'
    }
    $proc = [Diagnostics.Process]::GetProcessById($ProcessNumber)
    [void]$proc.Handle
    $birth = Start-Millis $proc.StartTime
    if ($birth -ne (Start-Millis $line.CreationDate) -or $proc.SessionId -ne $sessionNumber) {
        Deny '核对期间 Codex 进程发生变化。'
    }
    return @{ process = $proc; row = $line; started = $birth }
}

function Read-Parent($Child, [string]$Name) {
    $parent = Read-Part $Child.row.ParentProcessId $Name
    if ($parent.started -gt $Child.started) { Deny 'Codex 父进程的创建时间异常。' }
    return $parent
}

function Read-Desktop {
    $server = Read-Part $data.backendPid 'codex.exe'
    $bridge = Read-Parent $server 'node.exe'
    $launcher = Read-Parent $bridge 'exo-codex-bridge.exe'
    $appServer = '(?:^|[\s"])app-server(?:[\s"]|$)'
    if ($bridge.process.Id -ne $data.bridgePid -or $server.row.CommandLine -notmatch $appServer -or
        $bridge.row.CommandLine -notmatch '[\\/]codex-mux-bridge\.mjs(?:[\s"]|$)' -or
        $launcher.row.CommandLine -notmatch $appServer) {
        Deny '当前后台并非已认证桥启动的 Codex 桌面服务。'
    }
    if ($action -eq 'inspect' -and $server.row.ExecutablePath -ine $data.codexBin) {
        Deny '后台程序路径与已认证的 Codex 桥不一致。'
    }
    $parts = @($server, $bridge, $launcher)
    $desktop = Read-Parent $launcher $registration.name
    if ($desktop.row.ExecutablePath -ine $registration.exe) { Deny '启动器没有来自已注册的 Codex 桌面包。' }
    if ($desktop.row.CommandLine -match '(?:^|[\s"])--type=utility(?:[\s"]|$)') {
        $parts += $desktop
        $desktop = Read-Parent $desktop $registration.name
    }
    $roots = @(Read-Roots)
    if ($roots.Count -ne 1 -or $roots[0].ProcessId -ne $desktop.process.Id -or
        $desktop.row.ExecutablePath -ine $registration.exe -or
        [ExoDesktop]::AppId($desktop.process.Handle) -cne $registration.id) {
        Deny '无法唯一确认已注册的 Codex 桌面主进程，取消操作。'
    }
    $id = @{
        appId = $registration.id
        desktopPid = $desktop.process.Id; desktopStartedAt = $desktop.started
        bridgePid = $bridge.process.Id; bridgeStartedAt = $bridge.started
        backendPid = $server.process.Id; backendStartedAt = $server.started
    }
    if ($action -ne 'inspect') {
        foreach ($field in $id.Keys) {
            if ($id[$field] -cne $data.$field) { Deny 'Codex 进程身份已经变化，取消关闭。' }
        }
    }
    $main = $desktop.process
    $main.Refresh()
    $visible = [ExoDesktop]::Visible($main.Id, $main.MainWindowHandle)
    if ($visible -lt 0) { Deny '无法核对 Codex 桌面窗口。' }
    if ($visible -gt 1) { Deny '同一 Codex 进程有多个可见窗口，已停止，避免关闭其他工作。' }
    foreach ($part in ($parts + $desktop)) {
        if ($part.process.HasExited) { Deny '核对期间 Codex 进程已退出。' }
    }
    $check = [ExoDesktop]::CheckOrExit($main, $false)
    if ($check -ne 0) { Deny "Windows 无法确认只影响这个 Codex 桌面进程（$check），已停止。" }
    $idle = [ExoDesktop]::Idle()
    if ($idle -lt 0) { Deny '无法核对本机最近一次键鼠输入时间。' }
    if ($action -eq 'close') {
        if ($visible -ne 1) { Deny '没有可正常关闭的 Codex 主窗口，可能已驻留托盘。' }
        if ($idle -lt 5000) { Deny '近 5 秒有键鼠输入，取消关闭 Codex。' }
        $out = [Console]::OpenStandardOutput()
        $ready = $utf8.GetBytes("ready`n")
        $out.Write($ready, 0, $ready.Length)
        $out.Flush()
        if ($reader.ReadLine() -cne 'close') { Deny '未通过原会话复查，已取消关闭。' }
        if ([ExoDesktop]::Idle() -lt 5000 -or [ExoDesktop]::Visible($main.Id, $main.MainWindowHandle) -ne 1) {
            Deny '核对期间窗口或输入已变化，取消关闭。'
        }
        foreach ($part in ($parts + $desktop)) {
            if ($part.process.HasExited) { Deny '核对期间 Codex 进程已退出。' }
        }
        $code = [ExoDesktop]::CheckOrExit($main, $true)
        if ($code -ne 0) { Deny "Windows 未确认 Codex 正常退出（$code）。没有强制退出或再次请求。" }
        return @{ requested = $true }
    }
    $id.windowReady = ($visible -eq 1)
    $id.idleMs = $idle
    return $id
}

function Test-Original([int]$ProcessNumber, [long]$StartedAt) {
    try { $proc = [Diagnostics.Process]::GetProcessById($ProcessNumber) }
    catch [ArgumentException] { return $false }
    try {
        return ($proc.SessionId -eq $sessionNumber -and (Start-Millis $proc.StartTime) -eq $StartedAt)
    } finally { $proc.Dispose() }
}

function Read-State {
    $original = @{
        oldDesktopAlive = Test-Original $data.desktopPid $data.desktopStartedAt
        oldBridgeAlive = Test-Original $data.bridgePid $data.bridgeStartedAt
        oldBackendAlive = Test-Original $data.backendPid $data.backendStartedAt
        replacementPresent = $false
    }
    foreach ($candidate in @(Read-Roots)) {
        if ($candidate.ProcessId -ne $data.desktopPid -or (Start-Millis $candidate.CreationDate) -ne $data.desktopStartedAt) {
            $original.replacementPresent = $true
        }
    }
    return $original
}

function Invoke-Desktop {
    if ($sessionNumber -le 0) { Deny '未处于 Windows 用户桌面会话，已停止。' }
    if ($action -notin @('inspect','verify','close','state','launch')) { Deny '不支持此桌面动作。' }
    if ($action -ne 'inspect' -and $data.appId -cne $registration.id) { Deny '原 Codex 应用入口已经变化。' }
    if ($action -ne 'state') { Initialize-Native }
    if ($action -in @('inspect','verify','close')) { return Read-Desktop }
    $status = Read-State
    if ($action -eq 'state') { return $status }
    if ($status.replacementPresent) { return @{ launched = $false; replacementPresent = $true } }
    if ($status.oldDesktopAlive -or $status.oldBridgeAlive -or $status.oldBackendAlive) {
        Deny '旧 Codex 桌面、桥或后台尚未退出，取消启动。'
    }
    [ExoDesktop]::Launch($registration.id)
    return @{ launched = $true; replacementPresent = $false }
}

try {
    # A hidden WinPS process may have redirected streams without an attached console.
    $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
    $message = ConvertFrom-Json -InputObject ($reader.ReadLine())
    $action = $message.action
    $data = $message.data
    $sessionNumber = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $registration = Read-Registration
    $reply = @{ ok = $true; result = Invoke-Desktop }
} catch {
    $reason = 'Windows 未能确认 Codex 身份或操作结果，请核对进程状态，勿重复操作。'
    if ($_.Exception.Message.StartsWith('EXO: ')) { $reason = $_.Exception.Message.Substring(5) }
    $reply = @{ ok = $false; error = $reason }
}
$bytes = $utf8.GetBytes((ConvertTo-Json -InputObject $reply -Depth 4 -Compress))
$outputStream = [Console]::OpenStandardOutput()
$outputStream.Write($bytes, 0, $bytes.Length)
$outputStream.Flush()
