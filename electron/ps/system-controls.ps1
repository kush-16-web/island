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

switch ($Action.ToLowerInvariant()) {
  'status' {
    (Get-FullStatus) | ConvertTo-Json -Compress
  }
  'set-brightness' {
    $pct = [Math]::Max(0, [Math]::Min(100, [int]$Value))
    $ok = $false
    try {
      $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
      if ($null -ne $m) {
        $m.WmiSetBrightness(1, $pct) | Out-Null
        $ok = $true
      }
    } catch {}
    @{ ok = $ok; brightness = $pct } | ConvertTo-Json -Compress
  }
  'set-volume' {
    $pct = [Math]::Max(0, [Math]::Min(100, [int]$Value))
    $ok = [IslandSysAudio.MasterAudio]::SetVolume($pct)
    @{ ok = $ok; volume = $pct; muted = $false } | ConvertTo-Json -Compress
  }
  'toggle-mute' {
    $muted = [IslandSysAudio.MasterAudio]::ToggleMute()
    @{ ok = $true; muted = $muted } | ConvertTo-Json -Compress
  }
  'toggle-wifi' {
    $radios = Get-WinRtRadios
    $wifiRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'WiFi' } | Select-Object -First 1
    if ($null -ne $wifiRadio) {
      $nextOn = $wifiRadio.State.ToString() -ne 'On'
      $ok = Set-WinRtRadioState $wifiRadio $nextOn
      $ssid = if ($nextOn) { Get-WifiSsid } else { '' }
      @{ ok = $ok; wifiOn = $nextOn; wifiSsid = $ssid } | ConvertTo-Json -Compress
    } else {
      @{ ok = $false; error = 'Wi-Fi radio unavailable' } | ConvertTo-Json -Compress
    }
  }
  'toggle-bluetooth' {
    $radios = Get-WinRtRadios
    $btRadio = $radios | Where-Object { $_.Kind.ToString() -eq 'Bluetooth' } | Select-Object -First 1
    if ($null -ne $btRadio) {
      $nextOn = $btRadio.State.ToString() -ne 'On'
      $ok = Set-WinRtRadioState $btRadio $nextOn
      @{ ok = $ok; btOn = $nextOn } | ConvertTo-Json -Compress
    } else {
      @{ ok = $false; error = 'Bluetooth radio unavailable' } | ConvertTo-Json -Compress
    }
  }
  default {
    @{ ok = $false; error = "Unknown action: $Action" } | ConvertTo-Json -Compress
  }
}
