param([int]$ParentPid = 0)
$ErrorActionPreference = 'SilentlyContinue'

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class OsdHookNative {
    public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left, Top, Right, Bottom;
    }

    private const uint EVENT_OBJECT_CREATE = 0x8000;
    private const uint EVENT_OBJECT_SHOW = 0x8002;
    private const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
    private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    private const int OBJID_WINDOW = 0;
    private const int DWMWA_CLOAK = 13;

    [DllImport("user32.dll")]
    private static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern bool UnhookWinEvent(IntPtr hWinEventHook);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);

    [DllImport("user32.dll")]
    private static extern bool RedrawWindow(IntPtr hWnd, IntPtr lprcUpdate, IntPtr hrgnUpdate, uint flags);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    private static readonly object _lock = new object();
    private static readonly HashSet<IntPtr> _suppressed = new HashSet<IntPtr>();
    private static WinEventDelegate _procDelegate;
    private static IntPtr _hookCreate = IntPtr.Zero;
    private static IntPtr _hookShow = IntPtr.Zero;
    private static IntPtr _hookLoc = IntPtr.Zero;
    private static DateTime _debugUntilUtc = DateTime.MinValue;

    public static void MarkDebugWindow() {
        _debugUntilUtc = DateTime.UtcNow.AddMilliseconds(1500);
    }

    private static bool IsTargetOsdWindow(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return false;

        var clsSb = new StringBuilder(128);
        GetClassName(hwnd, clsSb, clsSb.Capacity);
        string cls = clsSb.ToString();
        if (cls == "NativeHWNDHost") return true;
        if (cls != "XamlExplorerHostIslandWindow") return false;

        var titleSb = new StringBuilder(64);
        GetWindowText(hwnd, titleSb, titleSb.Capacity);
        if (!string.IsNullOrEmpty(titleSb.ToString())) return false;

        RECT rc;
        if (!GetWindowRect(hwnd, out rc)) return false;
        int w = rc.Right - rc.Left;
        int h = rc.Bottom - rc.Top;
        if (w < 180 || w > 360 || h < 40 || h > 120) return false;

        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0) return false;
        try {
            string pname = Process.GetProcessById((int)pid).ProcessName;
            return pname.Equals("explorer", StringComparison.OrdinalIgnoreCase);
        } catch {
            return false;
        }
    }

    private static void SuppressWindow(IntPtr hwnd) {
        if (!IsTargetOsdWindow(hwnd)) return;

        IntPtr emptyRgn = CreateRectRgn(0, 0, 0, 0);
        if (emptyRgn != IntPtr.Zero) {
            SetWindowRgn(hwnd, emptyRgn, true);
        }

        lock (_lock) {
            _suppressed.Add(hwnd);
        }
    }

    private static void WinEventCallback(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime) {
        if (idObject != OBJID_WINDOW || hwnd == IntPtr.Zero) return;
        SuppressWindow(hwnd);
    }

    public static void SweepExisting() {
        EnumWindows((hWnd, lParam) => {
            if (IsWindowVisible(hWnd)) {
                SuppressWindow(hWnd);
            }
            return true;
        }, IntPtr.Zero);
    }

    public static void StartParentWatchdog(int parentPid) {
        if (parentPid <= 0) return;
        var t = new System.Threading.Thread(() => {
            try {
                var parent = Process.GetProcessById(parentPid);
                parent.WaitForExit();
            } catch {}
            RestoreAndUnhook();
            Environment.Exit(0);
        });
        t.IsBackground = true;
        t.Start();
    }

    public static void StartHookLoop(int parentPid) {
        _procDelegate = new WinEventDelegate(WinEventCallback);
        _hookCreate = SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_CREATE, IntPtr.Zero, _procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
        _hookShow = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, IntPtr.Zero, _procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
        _hookLoc = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, _procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
        SweepExisting();
        StartParentWatchdog(parentPid);
        AppDomain.CurrentDomain.ProcessExit += (s, e) => RestoreAndUnhook();
        Application.Run();
    }

    public static void ExitLoop() {
        RestoreAndUnhook();
        try { Application.Exit(); } catch {}
    }

    public static void RestoreAndUnhook() {
        if (_hookCreate != IntPtr.Zero) { UnhookWinEvent(_hookCreate); _hookCreate = IntPtr.Zero; }
        if (_hookShow != IntPtr.Zero) { UnhookWinEvent(_hookShow); _hookShow = IntPtr.Zero; }
        if (_hookLoc != IntPtr.Zero) { UnhookWinEvent(_hookLoc); _hookLoc = IntPtr.Zero; }
        try {
            EnumWindows((hWnd, lParam) => {
                if (IsTargetOsdWindow(hWnd)) {
                    lock (_lock) { _suppressed.Add(hWnd); }
                }
                return true;
            }, IntPtr.Zero);
        } catch {}
        lock (_lock) {
            foreach (var h in _suppressed) {
                try {
                    SetWindowRgn(h, IntPtr.Zero, true);
                    RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x0485);
                } catch {}
            }
            _suppressed.Clear();
        }
    }
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
    int GetMute(out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCom {}

public static class CoreAudioReader {
    private static IAudioEndpointVolume _ep;

    private static IAudioEndpointVolume GetEndpoint() {
        if (_ep != null) return _ep;
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
        IMMDevice dev;
        enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
        if (dev == null) return null;
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object o;
        dev.Activate(ref iid, 23, IntPtr.Zero, out o);
        _ep = o as IAudioEndpointVolume;
        return _ep;
    }

    public static bool TryRead(out int vol, out bool muted) {
        vol = -1; muted = false;
        try {
            var ep = GetEndpoint();
            if (ep == null) return false;
            float scalar;
            bool m;
            if (ep.GetMasterVolumeLevelScalar(out scalar) != 0) { _ep = null; return false; }
            ep.GetMute(out m);
            vol = (int)Math.Round(scalar * 100.0f);
            muted = m;
            return true;
        } catch {
            _ep = null;
            return false;
        }
    }
}
'@

Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition $code -Language CSharp | Out-Null

$bgScript = {
    param([int]$WatchPid)
    $lastVol = -1
    $lastMuted = $false
    $lastBri = -1
    $briTick = 0
    $lastBoundaryEmit = [DateTime]::MinValue
    $fastSweepUntil = [DateTime]::MinValue

    function Get-Brightness {
        try {
            $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
            if ($null -ne $m) { return [int]$m.CurrentBrightness }
        } catch {}
        return -1
    }

    $v = 0; $m = $false
    if ([CoreAudioReader]::TryRead([ref]$v, [ref]$m)) {
        $lastVol = $v
        $lastMuted = $m
    }
    $lastBri = Get-Brightness

    while ($true) {
        if ($WatchPid -gt 0) {
            try {
                $null = [System.Diagnostics.Process]::GetProcessById($WatchPid)
            } catch {
                [OsdHookNative]::ExitLoop()
                break
            }
        }
        $nowDt = [DateTime]::UtcNow
        $triggered = $false

        $curV = 0; $curM = $false
        if ([CoreAudioReader]::TryRead([ref]$curV, [ref]$curM)) {
            if ($lastVol -ge 0 -and ($curV -ne $lastVol -or $curM -ne $lastMuted)) {
                $delta = $curV - $lastVol
                if ($delta -eq 0 -and $curM -ne $lastMuted) { $delta = if ($curM) { -1 } else { 1 } }
                $lastVol = $curV
                $lastMuted = $curM
                $mutedStr = if ($curM) { 'true' } else { 'false' }
                [Console]::Out.WriteLine("{`"type`":`"volume`",`"value`":$curV,`"delta`":$delta,`"muted`":$mutedStr}")
                [Console]::Out.Flush()
                $triggered = $true
            } elseif ($lastVol -lt 0) {
                $lastVol = $curV
                $lastMuted = $curM
            } else {
                if (($nowDt - $lastBoundaryEmit).TotalMilliseconds -gt 140) {
                    $upPressed = ([OsdHookNative]::GetAsyncKeyState(0xAF) -band 0x8000) -ne 0
                    $dnPressed = ([OsdHookNative]::GetAsyncKeyState(0xAE) -band 0x8000) -ne 0
                    if ($curV -ge 100 -and $upPressed) {
                        $lastBoundaryEmit = $nowDt
                        [Console]::Out.WriteLine("{`"type`":`"volume`",`"value`":100,`"delta`":2,`"muted`":false}")
                        [Console]::Out.Flush()
                        $triggered = $true
                    } elseif ($curV -le 0 -and $dnPressed) {
                        $lastBoundaryEmit = $nowDt
                        $mutedStr = if ($curM) { 'true' } else { 'false' }
                        [Console]::Out.WriteLine("{`"type`":`"volume`",`"value`":0,`"delta`":-2,`"muted`":$mutedStr}")
                        [Console]::Out.Flush()
                        $triggered = $true
                    }
                }
            }
        }

        $briTick++
        if ($briTick -ge 2) {
            $briTick = 0
            $curB = Get-Brightness
            if ($curB -ge 0) {
                if ($lastBri -ge 0 -and $curB -ne $lastBri) {
                    $bDelta = $curB - $lastBri
                    $lastBri = $curB
                    [Console]::Out.WriteLine("{`"type`":`"brightness`",`"value`":$curB,`"delta`":$bDelta,`"muted`":false}")
                    [Console]::Out.Flush()
                    $triggered = $true
                } elseif ($lastBri -lt 0) {
                    $lastBri = $curB
                }
            }
        }

        if ($triggered) {
            $fastSweepUntil = $nowDt.AddMilliseconds(1500)
            [OsdHookNative]::SweepExisting()
        } elseif ($nowDt -le $fastSweepUntil) {
            [OsdHookNative]::SweepExisting()
        }

        if ($nowDt -le $fastSweepUntil) {
            Start-Sleep -Milliseconds 25
        } else {
            Start-Sleep -Milliseconds 65
        }
    }
}

$psWorker = [PowerShell]::Create().AddScript($bgScript).AddArgument($ParentPid)
$psWorker.BeginInvoke() | Out-Null

$stdinWorker = [PowerShell]::Create().AddScript({
    try {
        while ($true) {
            $line = [Console]::In.ReadLine()
            if ($null -eq $line -or $line.Trim() -eq 'quit') {
                [OsdHookNative]::ExitLoop()
                break
            }
        }
    } catch {
        [OsdHookNative]::ExitLoop()
    }
})
$stdinWorker.BeginInvoke() | Out-Null

try {
    [OsdHookNative]::StartHookLoop($ParentPid)
} finally {
    try { $psWorker.Dispose() } catch {}
    try { $stdinWorker.Dispose() } catch {}
    [OsdHookNative]::RestoreAndUnhook()
}
