$signature = @"
using System;
using System.Runtime.InteropServices;

public static class FullscreenChecker {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern IntPtr GetDesktopWindow();

    [DllImport("user32.dll")]
    public static extern IntPtr GetShellWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("shell32.dll")]
    public static extern int SHQueryUserNotificationState(out int pquns);

    private const int GWL_STYLE = -16;
    private const int WS_CAPTION = 0x00C00000;

    public static bool IsForegroundFullscreen() {
        int quns = 0;
        if (SHQueryUserNotificationState(out quns) == 0) {
            // QUNS_BUSY (2), QUNS_RUNNING_D3D_FULL_SCREEN (3), QUNS_PRESENTATION_MODE (4)
            if (quns == 2 || quns == 3 || quns == 4) {
                return true;
            }
        }

        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return false;
        if (hwnd == GetDesktopWindow() || hwnd == GetShellWindow()) return false;

        System.Text.StringBuilder className = new System.Text.StringBuilder(256);
        GetClassName(hwnd, className, 256);
        string cls = className.ToString();
        if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" ||
            cls == "Shell_SecondaryTrayWnd" || cls == "Windows.UI.Core.CoreWindow") {
            return false;
        }

        RECT appRect;
        if (!GetWindowRect(hwnd, out appRect)) return false;

        IntPtr hMon = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST
        if (hMon == IntPtr.Zero) return false;

        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(hMon, ref mi)) return false;

        // 1px tolerance handles fractional DPI scaling (125% / 150%) cleanly
        bool coversMonitor = (appRect.Left <= mi.rcMonitor.Left + 1 &&
                              appRect.Top <= mi.rcMonitor.Top + 1 &&
                              appRect.Right >= mi.rcMonitor.Right - 1 &&
                              appRect.Bottom >= mi.rcMonitor.Bottom - 1);

        if (!coversMonitor) return false;

        // If taskbar auto-hide is enabled (rcWork == rcMonitor), skip normal titled maximized windows
        bool workEqualsMonitor = (mi.rcWork.Left == mi.rcMonitor.Left &&
                                  mi.rcWork.Top == mi.rcMonitor.Top &&
                                  mi.rcWork.Right == mi.rcMonitor.Right &&
                                  mi.rcWork.Bottom == mi.rcMonitor.Bottom);

        if (workEqualsMonitor) {
            int style = GetWindowLong(hwnd, GWL_STYLE);
            bool hasCaption = (style & WS_CAPTION) == WS_CAPTION;
            if (hasCaption) return false;
        }

        return true;
    }
}
"@

Add-Type -TypeDefinition $signature
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$lastState = $null

while ($true) {
    try {
        $current = [FullscreenChecker]::IsForegroundFullscreen()
        if ($current -ne $lastState) {
            $lastState = $current
            if ($current) {
                Write-Output "FULLSCREEN:1"
            } else {
                Write-Output "FULLSCREEN:0"
            }
            [Console]::Out.Flush()
        }
    } catch {
        # Silent ignore to keep watcher robust
    }
    Start-Sleep -Milliseconds 500
}
