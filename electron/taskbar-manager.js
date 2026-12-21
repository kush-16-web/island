/**
 * taskbar-manager.js — Safe Windows 10/11 Taskbar Hider, AppBar, Window Enumerator & Crash Watchdog
 *
 * Uses `koffi` to call Win32 APIs directly from Node:
 * - FindWindowW / FindWindowExW / ShowWindow(SW_HIDE | SW_SHOW) on Shell_TrayWnd & Shell_SecondaryTrayWnd
 * - SHAppBarMessage (ABM_NEW / ABM_SETPOS / ABM_REMOVE) with physical pixel bounds
 * - EnumWindows + QueryFullProcessImageNameW + SetForegroundWindow for real running apps & window switching
 * - app.getFileIcon + shell.readShortcutLink for real Windows app icons & Taskbar pins
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

let koffi = null;
let user32 = null;
let shell32 = null;
let kernel32 = null;
let FindWindowW = null;
let FindWindowExW = null;
let ShowWindow = null;
let IsWindowVisible = null;
let IsIconic = null;
let SetForegroundWindow = null;
let GetForegroundWindow = null;
let GetWindowLongW = null;
let GetWindowTextW = null;
let GetWindowTextLengthW = null;
let GetWindowThreadProcessId = null;
let EnumWindows = null;
let EnumWindowsProc = null;
let OpenProcess = null;
let CloseHandle = null;
let QueryFullProcessImageNameW = null;
let SystemParametersInfoW = null;
let RECT_STRUCT = null;

const SW_HIDE = 0;
const SW_SHOW = 5;
const SW_RESTORE = 9;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SPI_SETWORKAREA = 0x002F;
const SPI_GETWORKAREA = 0x0030;
const SPIF_SENDCHANGE = 0x0002;

function ensureWin32() {
  if (process.platform !== 'win32') return false;
  if (user32) return true;
  try {
    koffi = require('koffi');
    user32 = koffi.load('user32.dll');
    shell32 = koffi.load('shell32.dll');
    kernel32 = koffi.load('kernel32.dll');

    FindWindowW = user32.func('__stdcall', 'FindWindowW', 'uintptr_t', ['str16', 'str16']);
    FindWindowExW = user32.func('__stdcall', 'FindWindowExW', 'uintptr_t', ['uintptr_t', 'uintptr_t', 'str16', 'str16']);
    ShowWindow = user32.func('__stdcall', 'ShowWindow', 'int', ['uintptr_t', 'int']);
    IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'int', ['uintptr_t']);
    IsIconic = user32.func('__stdcall', 'IsIconic', 'int', ['uintptr_t']);
    SetForegroundWindow = user32.func('__stdcall', 'SetForegroundWindow', 'int', ['uintptr_t']);
    GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'uintptr_t', []);
    GetWindowLongW = user32.func('__stdcall', 'GetWindowLongW', 'int32_t', ['uintptr_t', 'int']);
    GetWindowTextLengthW = user32.func('__stdcall', 'GetWindowTextLengthW', 'int', ['uintptr_t']);
    GetWindowTextW = user32.func('__stdcall', 'GetWindowTextW', 'int', ['uintptr_t', 'uint16_t*', 'int']);
    GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32_t', ['uintptr_t', 'uint32_t*']);

    EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(uintptr_t hwnd, uintptr_t lParam)');
    EnumWindows = user32.func('__stdcall', 'EnumWindows', 'int', [koffi.pointer(EnumWindowsProc), 'uintptr_t']);

    OpenProcess = kernel32.func('__stdcall', 'OpenProcess', 'uintptr_t', ['uint32_t', 'int', 'uint32_t']);
    CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'int', ['uintptr_t']);
    QueryFullProcessImageNameW = kernel32.func('__stdcall', 'QueryFullProcessImageNameW', 'int', ['uintptr_t', 'uint32_t', 'uint16_t*', 'uint32_t*']);

      RECT_STRUCT = koffi.struct('RECT', {
        left: 'long',
        top: 'long',
        right: 'long',
        bottom: 'long',
      });

      SystemParametersInfoW = user32.func('__stdcall', 'SystemParametersInfoW', 'int', [
        'uint32_t',
        'uint32_t',
        koffi.inout(koffi.pointer(RECT_STRUCT)),
        'uint32_t',
      ]);
      return true;
    } catch (err) {
      console.warn('[TaskbarManager] koffi Win32 init failed:', err?.message || err);
      return false;
    }
  }

function readUtf16Buf(buf, len) {
    if (!len || len <= 0) return '';
    return Buffer.from(buf.buffer, buf.byteOffset, len * 2).toString('utf16le');
  }

  function getAllTaskbarHwnds() {
    if (!ensureWin32()) return [];
    const hwnds = [];
    const primary = FindWindowW('Shell_TrayWnd', null);
    if (primary) hwnds.push(primary);
    let sec = FindWindowExW(0, 0, 'Shell_SecondaryTrayWnd', null);
    while (sec) {
      hwnds.push(sec);
      sec = FindWindowExW(0, sec, 'Shell_SecondaryTrayWnd', null);
    }
    return hwnds;
  }

  class TaskbarManager {
    constructor() {
      this._hidden = false;
      this._watchdog = null;
      this._savedWorkArea = null;
      this._iconCache = new Map();
      this._uwpIconCache = new Map();
      this._uwpWarmStarted = false;
    }

    isHidden() {
      return this._hidden;
    }

    hideNativeTaskbar() {
      const hwnds = getAllTaskbarHwnds();
      if (hwnds.length === 0) return { ok: false, reason: 'No taskbar handles found' };
      for (const h of hwnds) {
        ShowWindow(h, SW_HIDE);
      }
      this._hidden = true;
      this._startWatchdog();
      return { ok: true, count: hwnds.length };
    }

    showNativeTaskbar() {
      const hwnds = getAllTaskbarHwnds();
      for (const h of hwnds) {
        ShowWindow(h, SW_SHOW);
      }
      this._hidden = false;
      this._stopWatchdog();
      return { ok: true, count: hwnds.length };
    }

    restoreIfOrphaned() {
      const hwnds = getAllTaskbarHwnds();
      for (const h of hwnds) {
        if (!IsWindowVisible(h)) {
          ShowWindow(h, SW_SHOW);
        }
      }
    }

      registerAppBar(_hwndBuffer, bounds) {
        if (!ensureWin32() || !SystemParametersInfoW || !bounds) return false;
        try {
            if (!this._savedWorkArea) {
              const cur = { left: 0, top: 0, right: 0, bottom: 0 };
              if (SystemParametersInfoW(SPI_GETWORKAREA, 0, cur, 0)) {
                this._savedWorkArea = { ...cur };
              }
            }
              const next = {
                left: Math.round(bounds.x),
                top: 0,
                right: Math.round(bounds.x + bounds.width),
                bottom: Math.round(bounds.y),
              };
          SystemParametersInfoW(SPI_SETWORKAREA, 0, next, SPIF_SENDCHANGE);
          return true;
        } catch (err) {
          console.warn('[TaskbarManager] setWorkArea failed:', err?.message || err);
          return false;
        }
      }

      unregisterAppBar() {
        if (!ensureWin32() || !SystemParametersInfoW || !this._savedWorkArea) return;
        try {
          const restore = { ...this._savedWorkArea };
          SystemParametersInfoW(SPI_SETWORKAREA, 0, restore, SPIF_SENDCHANGE);
        } catch { }
        this._savedWorkArea = null;
      }

      focusWindow(hwnd) {
        if (!ensureWin32() || !hwnd) return false;
        try {
          const target = Number(hwnd);
          if (IsIconic(target)) {
            ShowWindow(target, SW_RESTORE);
          }
          SetForegroundWindow(target);
          return true;
        } catch {
          return false;
        }
      }

      getRunningWindows() {
        if (!ensureWin32()) return [];
        const results = [];
        const fgHwnd = Number(GetForegroundWindow() || 0);
        const titleBuf = new Uint16Array(260);
        const pathBuf = new Uint16Array(520);
        const pidOut = new Uint32Array(1);
        const sizeOut = new Uint32Array(1);

        const cb = koffi.register((hwnd) => {
          try {
            if (!IsWindowVisible(hwnd)) return true;
            const exStyle = GetWindowLongW(hwnd, GWL_EXSTYLE);
            if (exStyle & WS_EX_TOOLWINDOW) return true;
            const len = GetWindowTextLengthW(hwnd);
            if (len <= 0) return true;

            const copied = GetWindowTextW(hwnd, titleBuf, 259);
            const title = readUtf16Buf(titleBuf, copied).trim();
            if (!title || title === 'Program Manager' || title === 'Windows Input Experience') return true;

            pidOut[0] = 0;
            GetWindowThreadProcessId(hwnd, pidOut);
            const pid = pidOut[0];
            if (!pid || pid === process.pid) return true;

            let exePath = '';
            const hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if (hProc) {
              sizeOut[0] = 519;
              if (QueryFullProcessImageNameW(hProc, 0, pathBuf, sizeOut)) {
                exePath = readUtf16Buf(pathBuf, sizeOut[0]);
              }
              CloseHandle(hProc);
            }

            if (!exePath) return true;
            const exeName = path.basename(exePath).toLowerCase();
            if (exeName === 'shellexperiencehost.exe' || exeName === 'searchhost.exe' || exeName === 'textinputhost.exe') {
              return true;
            }

            results.push({
              hwnd: Number(hwnd),
              pid,
              title,
              exePath,
              exeName,
              isFocused: Number(hwnd) === fgHwnd,
            });
          } catch { }
          return true;
        }, koffi.pointer(EnumWindowsProc));

        try {
          EnumWindows(cb, 0);
        } finally {
          koffi.unregister(cb);
        }
        return results;
      }

  async _getIconDataUrl(filePath, app) {
        if (!filePath || !app?.getFileIcon) return '';
        const key = filePath.toLowerCase();
        if (this._iconCache.has(key)) return this._iconCache.get(key);
        try {
          const img = await app.getFileIcon(filePath, { size: 'large' });
          const dataUrl = img && !img.isEmpty() ? img.toDataURL() : '';
          if (dataUrl) this._iconCache.set(key, dataUrl);
          return dataUrl;
        } catch {
          return '';
        }
      }

      _warmUwpIconCache() {
        if (this._uwpWarmStarted || process.platform !== 'win32') return;
        this._uwpWarmStarted = true;
        const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @{}
$pkgs = Get-AppxPackage | Where-Object { $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation 'AppxManifest.xml')) }
foreach ($p in $pkgs) {
  $mPath = Join-Path $p.InstallLocation 'AppxManifest.xml'
  [xml]$xml = Get-Content -LiteralPath $mPath -Raw
  $disp = $xml.Package.Properties.DisplayName
  if ($disp -and $disp.StartsWith('ms-resource:')) { $disp = '' }
  $appNodes = $xml.Package.Applications.Application
  foreach ($a in $appNodes) {
    $ve = $a.VisualElements
    $logoRel = $ve.Square44x44Logo
    if (-not $logoRel) { $logoRel = $ve.Square150x150Logo }
    if (-not $logoRel) { $logoRel = $xml.Package.Properties.Logo }
    $name = $ve.DisplayName
    if (-not $name -or $name.StartsWith('ms-resource:')) { $name = $disp }
    if (-not $name -or $name.StartsWith('ms-resource:')) { $name = $p.Name }
    if ($logoRel) {
      $fullBase = Join-Path $p.InstallLocation $logoRel
      $dir = Split-Path $fullBase -Parent
      $stem = [System.IO.Path]::GetFileNameWithoutExtension($fullBase)
      $cand = $null
      if (Test-Path $fullBase) { $cand = $fullBase }
      elseif (Test-Path $dir) {
        $cand = Get-ChildItem -LiteralPath $dir -Filter "$stem*.png" | Where-Object { $_.Name -notmatch 'contrast' } | Sort-Object Length -Descending | Select-Object -First 1 -ExpandProperty FullName
      }
      if ($cand -and (Test-Path $cand)) {
        $k = ($name -replace '[^a-zA-Z0-9 ]','').Trim().ToLowerInvariant()
        if ($k -and -not $out.ContainsKey($k)) { $out[$k] = $cand }
      }
    }
  }
}
$out | ConvertTo-Json -Compress
`.trim();

        execFile('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
          if (err || !stdout) return;
          try {
            const map = JSON.parse(stdout.trim());
            for (const [k, filePath] of Object.entries(map || {})) {
              try {
                if (filePath && fs.existsSync(filePath)) {
                  const b64 = fs.readFileSync(filePath).toString('base64');
                  this._uwpIconCache.set(k, `data:image/png;base64,${b64}`);
                }
              } catch { }
            }
          } catch { }
        });
      }

      _findUwpIcon(label) {
        if (!label || this._uwpIconCache.size === 0) return '';
        const norm = String(label).replace(/[^a-zA-Z0-9 ]/g, '').trim().toLowerCase();
        if (!norm) return '';
        if (this._uwpIconCache.has(norm)) return this._uwpIconCache.get(norm);
        for (const [k, dataUrl] of this._uwpIconCache.entries()) {
          if (norm.includes(k) || k.includes(norm)) return dataUrl;
        }
        return '';
      }

  async getDockItems({ app, shell }) {
        this._warmUwpIconCache();
        const pinnedDir = path.join(
          process.env.APPDATA || '',
          'Microsoft',
          'Internet Explorer',
          'Quick Launch',
          'User Pinned',
          'TaskBar'
        );

        const running = this.getRunningWindows();
        const runningByExe = new Map();
        for (const w of running) {
          const key = w.exeName === 'applicationframehost.exe'
            ? `uwp_${(w.title || String(w.hwnd)).toLowerCase()}`
            : w.exeName;
          if (!runningByExe.has(key)) runningByExe.set(key, []);
          runningByExe.get(key).push(w);
        }

        const items = [];
        const seenExes = new Set();

        // 1. Read user's real Windows Taskbar pinned shortcuts
        if (fs.existsSync(pinnedDir) && shell?.readShortcutLink) {
          let files = [];
          try {
            files = fs.readdirSync(pinnedDir).filter((f) => f.toLowerCase().endsWith('.lnk')).sort();
          } catch { }

          for (const file of files) {
            const lnkPath = path.join(pinnedDir, file);
            try {
              let target = '';
              let args = '';
              let iconPath = lnkPath;
              try {
                const link = shell.readShortcutLink(lnkPath);
                target = link?.target || '';
                args = link?.args || '';
                if (link?.icon && fs.existsSync(link.icon)) iconPath = link.icon;
                else if (target && fs.existsSync(target)) iconPath = target;
              } catch { }

              const label = file.replace(/\.lnk$/i, '');
              const exeName = target ? path.basename(target).toLowerCase() : `uwp_${label.toLowerCase()}`;
              seenExes.add(exeName);
              const wins = runningByExe.get(exeName) || [];
              const icon = (!target || iconPath === lnkPath ? this._findUwpIcon(label) : '') || await this._getIconDataUrl(iconPath, app);
              items.push({
                id: `pin_${file}`,
                label,
                target: target || lnkPath,
                lnkPath,
                args,
                icon,
                isPinned: true,
                isRunning: wins.length > 0,
                isFocused: wins.some((w) => w.isFocused),
                hwnd: wins[0]?.hwnd || 0,
              });
            } catch { }
          }
        }

        // 2. Append unpinned running open apps
        for (const [exeName, wins] of runningByExe.entries()) {
          if (seenExes.has(exeName)) continue;
          seenExes.add(exeName);
          const first = wins[0];
          const icon = first.exeName === 'applicationframehost.exe'
            ? (this._findUwpIcon(first.title) || await this._getIconDataUrl(first.exePath, app))
            : await this._getIconDataUrl(first.exePath, app);
          items.push({
            id: `run_${exeName}_${first.hwnd}`,
            label: first.title,
            target: first.exePath,
            args: '',
            icon,
            isPinned: false,
            isRunning: true,
            isFocused: wins.some((w) => w.isFocused),
            hwnd: first.hwnd,
          });
        }

        return items;
      }

      _startWatchdog() {
        if (this._watchdog || process.platform !== 'win32') return;
        const pid = process.pid;
        const psScript = `
$targetPid = ${pid}
while ($true) {
  Start-Sleep -Milliseconds 600
  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { break }
}
Add-Type -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr FindWindowW(string c, string w);
[DllImport("user32.dll")] public static extern IntPtr FindWindowExW(IntPtr p, IntPtr cAfter, string c, string w);
[DllImport("user32.dll")] public static extern int ShowWindow(IntPtr h, int cmd);
'@ -Name Win32Restore -Namespace IslandWatchdog -ErrorAction SilentlyContinue
$h = [IslandWatchdog.Win32Restore]::FindWindowW("Shell_TrayWnd", $null)
if ($h -ne [IntPtr]::Zero) { [void][IslandWatchdog.Win32Restore]::ShowWindow($h, 5) }
$sec = [IslandWatchdog.Win32Restore]::FindWindowExW([IntPtr]::Zero, [IntPtr]::Zero, "Shell_SecondaryTrayWnd", $null)
while ($sec -ne [IntPtr]::Zero) {
  [void][IslandWatchdog.Win32Restore]::ShowWindow($sec, 5)
  $sec = [IslandWatchdog.Win32Restore]::FindWindowExW([IntPtr]::Zero, $sec, "Shell_SecondaryTrayWnd", $null)
}
`.trim();

        try {
          this._watchdog = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          this._watchdog.unref();
        } catch (err) {
          console.warn('[TaskbarManager] watchdog spawn failed:', err?.message || err);
        }
      }

      _stopWatchdog() {
        if (!this._watchdog) return;
        try { this._watchdog.kill(); } catch { }
        this._watchdog = null;
      }

      dispose() {
        this.unregisterAppBar();
        this.showNativeTaskbar();
      }
    }

module.exports = { TaskbarManager };
