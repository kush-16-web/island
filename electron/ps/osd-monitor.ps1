param([int]$ParentPid = 0)
$ErrorActionPreference = 'SilentlyContinue'

$code = @'
using System;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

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
    int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
    int VolumeStepUp(Guid pguidEventContext);
    int VolumeStepDown(Guid pguidEventContext);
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
    [ThreadStatic]
    private static IAudioEndpointVolume _threadEp;

    private static IAudioEndpointVolume GetEndpoint() {
        if (_threadEp != null) return _threadEp;
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
        IMMDevice dev;
        int hrDev = enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
        if (hrDev != 0 || dev == null) {
            Console.Error.WriteLine("[osd-monitor] GetDefaultAudioEndpoint failed hr=0x" + hrDev.ToString("X8"));
            return null;
        }
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object o;
        int hrAct = dev.Activate(ref iid, 23, IntPtr.Zero, out o);
        if (hrAct != 0 || o == null) {
            Console.Error.WriteLine("[osd-monitor] IMMDevice.Activate failed hr=0x" + hrAct.ToString("X8"));
            return null;
        }
        _threadEp = o as IAudioEndpointVolume;
        return _threadEp;
    }

    public static bool TryRead(out int vol, out bool muted) {
        vol = -1; muted = false;
        try {
            var ep = GetEndpoint();
            if (ep == null) return false;
            float scalar;
            bool m;
            int hr = ep.GetMasterVolumeLevelScalar(out scalar);
            if (hr != 0) { _threadEp = null; return false; }
            ep.GetMute(out m);
            vol = (int)Math.Round(scalar * 100.0f);
            muted = m;
            return true;
        } catch (Exception ex) {
            Console.Error.WriteLine("[osd-monitor] TryRead error: " + ex.Message);
            _threadEp = null;
            return false;
        }
    }

    public static void AdjustScalar(float delta) {
        try {
            var ep = GetEndpoint();
            if (ep == null) return;
            float scalar;
            int hrGet = ep.GetMasterVolumeLevelScalar(out scalar);
            if (hrGet != 0) {
                Console.Error.WriteLine("[osd-monitor] GetMasterVolumeLevelScalar failed hr=0x" + hrGet.ToString("X8"));
                _threadEp = null;
                return;
            }
            float next = Math.Max(0.0f, Math.Min(1.0f, scalar + delta));
            next = (float)(Math.Round(next * 50.0) / 50.0);
            int hrSet = ep.SetMasterVolumeLevelScalar(next, Guid.Empty);
            if (hrSet != 0) {
                Console.Error.WriteLine("[osd-monitor] SetMasterVolumeLevelScalar failed hr=0x" + hrSet.ToString("X8"));
                _threadEp = null;
                return;
            }
            if (delta > 0.0f) {
                bool muted;
                if (ep.GetMute(out muted) == 0 && muted) {
                    ep.SetMute(false, Guid.Empty);
                }
            }
        } catch (Exception ex) {
            Console.Error.WriteLine("[osd-monitor] AdjustScalar error: " + ex.Message);
            _threadEp = null;
        }
    }

    public static void ToggleMute() {
        try {
            var ep = GetEndpoint();
            if (ep == null) return;
            bool m;
            int hrGet = ep.GetMute(out m);
            if (hrGet != 0) {
                Console.Error.WriteLine("[osd-monitor] GetMute failed hr=0x" + hrGet.ToString("X8"));
                _threadEp = null;
                return;
            }
            int hrSet = ep.SetMute(!m, Guid.Empty);
            if (hrSet != 0) {
                Console.Error.WriteLine("[osd-monitor] SetMute failed hr=0x" + hrSet.ToString("X8"));
                _threadEp = null;
            }
        } catch (Exception ex) {
            Console.Error.WriteLine("[osd-monitor] ToggleMute error: " + ex.Message);
            _threadEp = null;
        }
    }
}

public static class WmiBrightnessHelper {
    public static int GetBrightness() {
        try {
            using (var s = new ManagementObjectSearcher(@"root\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness")) {
                foreach (ManagementObject obj in s.Get()) {
                    return Convert.ToInt32(obj["CurrentBrightness"]);
                }
            }
        } catch {}
        return -1;
    }

    public static int AdjustBrightness(int delta) {
        try {
            int cur = GetBrightness();
            if (cur < 0) return -1;
            int next = Math.Max(0, Math.Min(100, cur + delta));
            using (var s = new ManagementObjectSearcher(@"root\WMI", "SELECT * FROM WmiMonitorBrightnessMethods")) {
                foreach (ManagementObject obj in s.Get()) {
                    obj.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, (byte)next });
                    return next;
                }
            }
        } catch (Exception ex) {
            Console.Error.WriteLine("[osd-monitor] WmiSetBrightness error: " + ex.Message);
        }
        return -1;
    }
}

public static class OsdHookNative {
    public delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const int VK_VOLUME_MUTE = 0xAD;
    private const int VK_VOLUME_DOWN = 0xAE;
    private const int VK_VOLUME_UP = 0xAF;
    private const int VK_CONTROL = 0x11;
    private const int VK_LCONTROL = 0xA2;
    private const int VK_RCONTROL = 0xA3;
    private const int VK_MENU = 0x12;
    private const int VK_LMENU = 0xA4;
    private const int VK_RMENU = 0xA5;
    private const int VK_UP = 0x26;
    private const int VK_DOWN = 0x28;

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    private static LowLevelKeyboardProc _procDelegate;
    private static IntPtr _hookId = IntPtr.Zero;
    private static DateTime _lastBoundaryUtc = DateTime.MinValue;
    private static bool _altDown = false;
    private static bool _ctrlDown = false;

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            bool isDown = (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN);
            bool isUp = (wParam == (IntPtr)WM_KEYUP || wParam == (IntPtr)WM_SYSKEYUP);
            if (isDown || isUp) {
                int vk = Marshal.ReadInt32(lParam);
                if (vk == VK_MENU || vk == VK_LMENU || vk == VK_RMENU) {
                    _altDown = isDown;
                } else if (vk == VK_CONTROL || vk == VK_LCONTROL || vk == VK_RCONTROL) {
                    _ctrlDown = isDown;
                }

                if (isDown) {
                    if (vk == VK_VOLUME_UP) {
                        CoreAudioReader.AdjustScalar(0.02f);
                        EmitBoundaryIfAtEdge(true);
                        return (IntPtr)1;
                    }
                    if (vk == VK_VOLUME_DOWN) {
                        CoreAudioReader.AdjustScalar(-0.02f);
                        EmitBoundaryIfAtEdge(false);
                        return (IntPtr)1;
                    }
                    if (vk == VK_VOLUME_MUTE) {
                        CoreAudioReader.ToggleMute();
                        return (IntPtr)1;
                    }

                    if ((vk == VK_UP || vk == VK_DOWN) && _altDown && !_ctrlDown) {
                        int delta = vk == VK_UP ? 5 : -5;
                        int newVal = WmiBrightnessHelper.AdjustBrightness(delta);
                        if (newVal >= 0) {
                            Console.Out.WriteLine("{\"type\":\"brightness\",\"value\":" + newVal + ",\"delta\":" + delta + ",\"muted\":false}");
                            Console.Out.Flush();
                        }
                        return (IntPtr)1;
                    }
                }
            }
        }
        return CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    private static void EmitBoundaryIfAtEdge(bool isUp) {
        int v; bool m;
        if (!CoreAudioReader.TryRead(out v, out m)) return;
        var now = DateTime.UtcNow;
        if ((now - _lastBoundaryUtc).TotalMilliseconds < 120) return;
        if (isUp && v >= 100) {
            _lastBoundaryUtc = now;
            Console.Out.WriteLine("{\"type\":\"volume\",\"value\":100,\"delta\":2,\"muted\":false}");
            Console.Out.Flush();
        } else if (!isUp && v <= 0) {
            _lastBoundaryUtc = now;
            string ms = m ? "true" : "false";
            Console.Out.WriteLine("{\"type\":\"volume\",\"value\":0,\"delta\":-2,\"muted\":" + ms + "}");
            Console.Out.Flush();
        }
    }

    public static void StartParentWatchdog(int parentPid) {
        if (parentPid <= 0) return;
        var t = new Thread(() => {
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
        _procDelegate = new LowLevelKeyboardProc(HookCallback);
        using (var curProc = Process.GetCurrentProcess())
        using (var curMod = curProc.MainModule) {
            _hookId = SetWindowsHookEx(WH_KEYBOARD_LL, _procDelegate, GetModuleHandle(curMod.ModuleName), 0);
        }
        StartParentWatchdog(parentPid);
        AppDomain.CurrentDomain.ProcessExit += (s, e) => RestoreAndUnhook();
        Application.Run();
    }

    public static void ExitLoop() {
        RestoreAndUnhook();
        try { Application.Exit(); } catch {}
    }

    public static void RestoreAndUnhook() {
        if (_hookId != IntPtr.Zero) {
            UnhookWindowsHookEx(_hookId);
            _hookId = IntPtr.Zero;
        }
    }
}
'@

Add-Type -ReferencedAssemblies System.Windows.Forms,System.Management -TypeDefinition $code -Language CSharp | Out-Null

$bgScript = {
    param([int]$WatchPid)
    $lastVol = -1
    $lastMuted = $false
    $lastBri = -1
    $briTick = 0

    $v = 0; $m = $false
    if ([CoreAudioReader]::TryRead([ref]$v, [ref]$m)) {
        $lastVol = $v
        $lastMuted = $m
    }
    $lastBri = [WmiBrightnessHelper]::GetBrightness()

    while ($true) {
        if ($WatchPid -gt 0) {
            try {
                $null = [System.Diagnostics.Process]::GetProcessById($WatchPid)
            } catch {
                [OsdHookNative]::ExitLoop()
                break
            }
        }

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
            } elseif ($lastVol -lt 0) {
                $lastVol = $curV
                $lastMuted = $curM
            }
        }

        $briTick++
        if ($briTick -ge 2) {
            $briTick = 0
            $curB = [WmiBrightnessHelper]::GetBrightness()
            if ($curB -ge 0) {
                if ($lastBri -ge 0 -and $curB -ne $lastBri) {
                    $bDelta = $curB - $lastBri
                    $lastBri = $curB
                    [Console]::Out.WriteLine("{`"type`":`"brightness`",`"value`":$curB,`"delta`":$bDelta,`"muted`":false}")
                    [Console]::Out.Flush()
                } elseif ($lastBri -lt 0) {
                    $lastBri = $curB
                }
            }
        }

        Start-Sleep -Milliseconds 65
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
