'use strict';

const { execFileSync, spawn } = require('child_process');
const path = require('path');

const RESTORE_PS = `
Add-Type -TypeDefinition '
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class OsdSweepRestore {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr h, IntPtr r, bool b);
  [DllImport("user32.dll")] public static extern bool RedrawWindow(IntPtr h, IntPtr u, IntPtr r, uint f);
  public static void Run() {
    EnumWindows((h, l) => {
      var sb = new StringBuilder(128);
      GetClassName(h, sb, sb.Capacity);
      string cls = sb.ToString();
      if (cls != "XamlExplorerHostIslandWindow" && cls != "NativeHWNDHost") return true;
      if (cls == "XamlExplorerHostIslandWindow") {
        var t = new StringBuilder(64);
        GetWindowText(h, t, t.Capacity);
        if (!string.IsNullOrEmpty(t.ToString())) return true;
        RECT rc;
        if (!GetWindowRect(h, out rc)) return true;
        int w = rc.R - rc.L, ht = rc.B - rc.T;
        if (w < 180 || w > 360 || ht < 40 || ht > 120) return true;
        uint pid = 0; GetWindowThreadProcessId(h, out pid);
        try { if (!Process.GetProcessById((int)pid).ProcessName.Equals("explorer", StringComparison.OrdinalIgnoreCase)) return true; } catch { return true; }
      }
      SetWindowRgn(h, IntPtr.Zero, true);
      RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x0485);
      return true;
    }, IntPtr.Zero);
  }
}
' -Language CSharp | Out-Null
[OsdSweepRestore]::Run()
`;

class OsdMonitorService {
  constructor() {
    this.scriptPath = path.join(__dirname, 'ps', 'osd-monitor.ps1');
    this._proc = null;
    this._buf = '';
    this._onUpdate = null;
    this._stopping = false;
  }

  restoreOsdSync() {
    if (process.platform !== 'win32') return;
    try {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', RESTORE_PS],
        { windowsHide: true, timeout: 2500, stdio: 'ignore' }
      );
    } catch {}
  }

  start(onUpdate) {
    this._onUpdate = onUpdate;
    if (process.platform !== 'win32') return;
    if (this._proc && !this._proc.killed) return;
    this._stopping = false;

    try {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath, '-ParentPid', String(process.pid)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
      );
      this._buf = '';
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        this._buf += chunk;
        let idx;
        while ((idx = this._buf.indexOf('\n')) >= 0) {
          const line = this._buf.slice(0, idx).trim();
          this._buf = this._buf.slice(idx + 1);
          if (!line) continue;
          try {
            const payload = JSON.parse(line);
            if (payload && (payload.type === 'volume' || payload.type === 'brightness')) {
              this._onUpdate?.(payload);
            }
          } catch {}
        }
      });
      proc.on('exit', () => {
        if (this._proc === proc) this._proc = null;
      });
      this._proc = proc;
    } catch {}
  }

  stop() {
    this._stopping = true;
    const proc = this._proc;
    this._proc = null;
    if (proc && !proc.killed) {
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write('quit\n');
          proc.stdin.end();
        }
      } catch {}
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill();
        } catch {}
      }, 600).unref?.();
    }
    this.restoreOsdSync();
  }
}

module.exports = new OsdMonitorService();
