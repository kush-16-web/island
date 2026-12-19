param(
  [Parameter(Position = 0)][string]$Action = 'status',
  [Parameter(Position = 1)][string]$Value = ''
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

namespace IslandSysAudio {
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
  }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  public class MMDeviceEnumeratorCom {}

  public static class MasterAudio {
    private static IAudioEndpointVolume GetEndpoint() {
      var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
      IMMDevice dev = null;
      enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
      if (dev == null) return null;
      Guid iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
      object epObj = null;
      dev.Activate(ref iid, 23, IntPtr.Zero, out epObj);
      return epObj as IAudioEndpointVolume;
    }

    public static int GetVolume() {
      var ep = GetEndpoint();
      if (ep == null) return -1;
      float scalar = 0f;
      ep.GetMasterVolumeLevelScalar(out scalar);
      return (int)Math.Round(scalar * 100f);
    }

    public static bool GetMute() {
      var ep = GetEndpoint();
      if (ep == null) return false;
      bool muted = false;
      ep.GetMute(out muted);
      return muted;
    }

    public static bool SetVolume(int pct) {
      var ep = GetEndpoint();
      if (ep == null) return false;
      float scalar = Math.Max(0f, Math.Min(1f, pct / 100f));
      Guid ctx = Guid.Empty;
      ep.SetMasterVolumeLevelScalar(scalar, ref ctx);
      if (pct > 0) ep.SetMute(false, ref ctx);
      return true;
    }

    public static bool ToggleMute() {
      var ep = GetEndpoint();
      if (ep == null) return false;
      bool cur = false;
      ep.GetMute(out cur);
      Guid ctx = Guid.Empty;
      ep.SetMute(!cur, ref ctx);
      return !cur;
    }
  }
}
"@ | Out-Null

function Get-WinRtRadios {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
    $null = [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
    $null = [Windows.Devices.Radios.RadioState, Windows.System.Devices, ContentType = WindowsRuntime]
    $null = [Windows.Devices.Radios.RadioKind, Windows.System.Devices, ContentType = WindowsRuntime]
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $op = [Windows.Devices.Radios.Radio]::GetRadiosAsync()
    $task = $asTaskGeneric.MakeGenericMethod([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]).Invoke($null, @($op))
    $task.Wait(1800) | Out-Null
    return $task.Result
  } catch {
    return @()
  }
}

function Set-WinRtRadioState($radio, [bool]$turnOn) {
  try {
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $target = if ($turnOn) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
    $op = $radio.SetStateAsync($target)
    $task = $asTaskGeneric.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus]).Invoke($null, @($op))
    $task.Wait(2200) | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Get-WifiSsid {
  try {
    $out = & netsh wlan show interfaces 2>$null
    foreach ($line in $out) {
      if ($line -match '^\s*SSID\s*:\s*(.+)$') {
        $ssid = $Matches[1].Trim()
        if ($ssid) { return $ssid }
      }
    }
  } catch {}
  return ''
}

function Get-BrightnessStatus {
  try {
    $b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1
    if ($null -ne $b) {
      return @{ supported = $true; value = [int]$b.CurrentBrightness }
    }
  } catch {}
  return @{ supported = $false; value = 75 }
}

function Get-FullStatus {
  $radios = Get-WinRtRadios
  $wifiRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'WiFi' } | Select-Object -First 1
  $btRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'Bluetooth' } | Select-Object -First 1

  $wifiSupported = $null -ne $wifiRadio
  $wifiOn = if ($wifiSupported) { $wifiRadio.State.ToString() -eq 'On' } else { $false }
  $wifiSsid = if ($wifiOn) { Get-WifiSsid } else { '' }
  if (-not $wifiSupported) {
    $ssidTest = Get-WifiSsid
    if ($ssidTest) { $wifiSupported = $true; $wifiOn = $true; $wifiSsid = $ssidTest }
  }

  $btSupported = $null -ne $btRadio
  $btOn = if ($btSupported) { $btRadio.State.ToString() -eq 'On' } else { $false }

  $bri = Get-BrightnessStatus
  $vol = [IslandSysAudio.MasterAudio]::GetVolume()
  $muted = [IslandSysAudio.MasterAudio]::GetMute()

  return @{
    ok = $true
    wifiSupported = $wifiSupported
    wifiOn = $wifiOn
    wifiSsid = $wifiSsid
    btSupported = $btSupported
    btOn = $btOn
    brightnessSupported = $bri.supported
    brightness = $bri.value
    volumeSupported = ($vol -ge 0)
    volume = if ($vol -ge 0) { $vol } else { 75 }
    muted = $muted
  }
}

function Invoke-ControlAction([string]$Act, [string]$Val) {
  switch ($Act.ToLowerInvariant()) {
    'status' {
      return (Get-FullStatus)
    }
    'set-brightness' {
      $pct = [Math]::Max(0, [Math]::Min(100, [int]$Val))
      $ok = $false
      try {
        if ($null -eq $script:WmiBriMethods) {
          $script:WmiBriMethods = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
        }
        if ($null -ne $script:WmiBriMethods) {
          Invoke-CimMethod -InputObject $script:WmiBriMethods -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$pct } | Out-Null
          $ok = $true
        }
      } catch {
        $script:WmiBriMethods = $null
      }
      return @{ ok = $ok; brightness = $pct }
    }
    'set-volume' {
      $pct = [Math]::Max(0, [Math]::Min(100, [int]$Val))
      $ok = [IslandSysAudio.MasterAudio]::SetVolume($pct)
      return @{ ok = $ok; volume = $pct; muted = $false }
    }
    'toggle-mute' {
      $muted = [IslandSysAudio.MasterAudio]::ToggleMute()
      return @{ ok = $true; muted = $muted }
    }
    'toggle-wifi' {
      $radios = Get-WinRtRadios
      $wifiRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'WiFi' } | Select-Object -First 1
      if ($null -ne $wifiRadio) {
        $nextOn = $wifiRadio.State.ToString() -ne 'On'
        $ok = Set-WinRtRadioState $wifiRadio $nextOn
        $ssid = if ($nextOn) { Get-WifiSsid } else { '' }
        return @{ ok = $ok; wifiOn = $nextOn; wifiSsid = $ssid }
      }
      return @{ ok = $false; error = 'Wi-Fi radio unavailable' }
    }
    'toggle-bluetooth' {
      $radios = Get-WinRtRadios
      $btRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'Bluetooth' } | Select-Object -First 1
      if ($null -ne $btRadio) {
        $nextOn = $btRadio.State.ToString() -ne 'On'
        $ok = Set-WinRtRadioState $btRadio $nextOn
        return @{ ok = $ok; btOn = $nextOn }
      }
      return @{ ok = $false; error = 'Bluetooth radio unavailable' }
    }
    'open-quick-settings' {
      Add-Type -MemberDefinition @'
[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
'@ -Name Win32QuickSettings -Namespace IslandSysQuick -ErrorAction SilentlyContinue
      [IslandSysQuick.Win32QuickSettings]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
      [IslandSysQuick.Win32QuickSettings]::keybd_event(0x41, 0, 0, [UIntPtr]::Zero)
      [IslandSysQuick.Win32QuickSettings]::keybd_event(0x41, 0, 2, [UIntPtr]::Zero)
      [IslandSysQuick.Win32QuickSettings]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
      return @{ ok = $true }
    }
    default {
      return @{ ok = $false; error = "Unknown action: $Act" }
    }
  }
}

if ($Action.ToLowerInvariant() -eq 'daemon') {
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }
    try {
      $req = $trimmed | ConvertFrom-Json
      $res = Invoke-ControlAction ([string]$req.action) ([string]$req.value)
      $out = @{ id = $req.id; res = $res } | ConvertTo-Json -Compress
      [Console]::Out.WriteLine($out)
      [Console]::Out.Flush()
    } catch {
      $errOut = @{ id = 0; res = @{ ok = $false; error = 'Daemon parse error' } } | ConvertTo-Json -Compress
      [Console]::Out.WriteLine($errOut)
      [Console]::Out.Flush()
    }
  }
} else {
  (Invoke-ControlAction $Action $Value) | ConvertTo-Json -Compress
}
