param(
    [string]$Mode = 'watch',
    [string]$Action = '',
    [double]$Position = 0,
    [string]$TargetApp = ''
)

# Reads and controls "what's playing" through the Windows System Media Transport Controls (SMTC),
# enumerating active sessions so smart filtering can prioritize music players over noisy browser tabs.
#   -Mode watch    : prints one JSON line whenever active sessions change (and every ~1 s)
#   -Mode control  : -Action playpause | next | previous | seek -Position <sec> [-TargetApp <id>]

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($operation, [Type]$resultType) {
    $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.Wait(-1) | Out-Null
    $task.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]

$manager = Await ($managerType::RequestAsync()) $managerType

function Emit($payload) {
    [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 5))
    [Console]::Out.Flush()
}

function Invoke-SmtcCommand($act, $targetApp, $pos) {
    $session = $null
    if ($targetApp) {
        try {
            $all = $manager.GetSessions()
            foreach ($s in $all) {
                if (('' + $s.SourceAppUserModelId) -eq $targetApp) {
                    $session = $s
                    break
                }
            }
        } catch {}
    }
    if (-not $session) {
        $session = $manager.GetCurrentSession()
    }
    if ($session) {
        switch ($act) {
            'playpause' { [void](Await ($session.TryTogglePlayPauseAsync()) ([bool])) }
            'play'      { [void](Await ($session.TryPlayAsync()) ([bool])) }
            'pause'     { [void](Await ($session.TryPauseAsync()) ([bool])) }
            'next'      { [void](Await ($session.TrySkipNextAsync()) ([bool])) }
            'previous'  { [void](Await ($session.TrySkipPreviousAsync()) ([bool])) }
            'seek'      {
                $ticks = [Int64]([double]$pos * 10000000.0)
                [void](Await ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]))
            }
        }
    }
}

if ($Mode -eq 'control') {
    Invoke-SmtcCommand $Action $TargetApp $Position
    exit 0
}

if ($Mode -eq 'daemon') {
    while ($null -ne ($line = [Console]::In.ReadLine())) {
        if (-not $line) { continue }
        try {
            $cmd = $line | ConvertFrom-Json
            Invoke-SmtcCommand ('' + $cmd.action) ('' + $cmd.targetApp) ($cmd.position)
        } catch {}
    }
    exit 0
}

$asStreamMethod = ([System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsStream' -and $_.GetParameters().Count -eq 1
})[0]

function Get-Art($props) {
    try {
        $ref = $props.Thumbnail
        if (-not $ref) { return $null }
        $stream = Await ($ref.OpenReadAsync()) $streamType
        if (-not $stream) { return $null }
        $net = $asStreamMethod.Invoke($null, @($stream))
        if (-not $net) { return $null }
        $memory = New-Object System.IO.MemoryStream
        $net.CopyTo($memory)
        $bytes = $memory.ToArray()
        if ($bytes.Length -eq 0 -or $bytes.Length -gt 3000000) { return $null }

        $ct = '' + $stream.ContentType
        if (-not $ct) {
            if ($bytes.Length -gt 4 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47) {
                $ct = 'image/png'
            } else {
                $ct = 'image/jpeg'
            }
        }
        return 'data:' + $ct + ';base64,' + [Convert]::ToBase64String($bytes)
    } catch {
        return $null
    }
}

$lastSig = ''
$lastError = ''
$lastEmit = [DateTime]::MinValue
$artByKey = @{}
$artTriesByKey = @{}
$lastArtByApp = @{}
$lastKeyByApp = @{}
$artConfirmedByKey = @{}

while ($true) {
    try {
        $currentSession = $manager.GetCurrentSession()
        $currentApp = if ($currentSession) { '' + $currentSession.SourceAppUserModelId } else { '' }
        $allSessions = $manager.GetSessions()

        $sessionPayloads = @()
        $sigParts = @()
        $activeKeys = @{}

        if ($allSessions) {
            foreach ($s in $allSessions) {
                try {
                    $props = Await ($s.TryGetMediaPropertiesAsync()) $propsType
                    $playback = $s.GetPlaybackInfo()
                    $timeline = $s.GetTimelineProperties()
                    $status = $playback.PlaybackStatus.ToString()
                    $appId = '' + $s.SourceAppUserModelId
                    $title = '' + $props.Title
                    $artist = '' + $props.Artist
                    $key = $appId + '|' + $title + '|' + $artist
                    $activeKeys[$key] = $true

                    if (-not $artConfirmedByKey.ContainsKey($key)) {
                        $tries = if ($artTriesByKey.ContainsKey($key)) { [int]$artTriesByKey[$key] } else { 0 }
                        if ($tries -lt 8 -and ($status -eq 'Playing' -or $status -eq 'Paused')) {
                            $artTriesByKey[$key] = $tries + 1
                            $art = Get-Art $props
                            if ($art) {
                                $prevAppArt = if ($lastArtByApp.ContainsKey($appId)) { $lastArtByApp[$appId] } else { $null }
                                $prevAppKey = if ($lastKeyByApp.ContainsKey($appId)) { $lastKeyByApp[$appId] } else { $null }
                                $isStaleFromPrevTrack = ($prevAppKey -and $prevAppKey -ne $key -and $prevAppArt -and $art -eq $prevAppArt)

                                if (-not $isStaleFromPrevTrack) {
                                    $artByKey[$key] = $art
                                    $artConfirmedByKey[$key] = $true
                                    $lastArtByApp[$appId] = $art
                                    $lastKeyByApp[$appId] = $key
                                } elseif ($tries -ge 4) {
                                    # Same cover across consecutive tracks (e.g. same album)
                                    $artByKey[$key] = $art
                                    $artConfirmedByKey[$key] = $true
                                    $lastKeyByApp[$appId] = $key
                                }
                            }
                        }
                    }

                    $posSec = $timeline.Position.TotalSeconds
                    $durSec = ($timeline.EndTime - $timeline.StartTime).TotalSeconds

                    if ($status -eq 'Playing' -and $timeline.LastUpdatedTime) {
                        try {
                            $lastUpdatedUtc = $timeline.LastUpdatedTime.UtcDateTime
                            $sinceUpdate = ([DateTime]::UtcNow - $lastUpdatedUtc).TotalSeconds
                            if ($sinceUpdate -gt 0 -and $sinceUpdate -lt 86400) {
                                $posSec = $posSec + $sinceUpdate
                            }
                        } catch {}
                    }

                    if ($durSec -gt 0 -and $posSec -gt $durSec) {
                        $posSec = $durSec
                    }

                    $cachedArt = if ($artByKey.ContainsKey($key)) { $artByKey[$key] } else { $null }
                    $isCurr = ($currentApp -and $appId -eq $currentApp)

                    $sessionPayloads += @{
                        ok        = $true
                        key       = $key
                        app       = $appId
                        title     = $title
                        artist    = $artist
                        album     = '' + $props.AlbumTitle
                        status    = $status
                        pos       = $posSec
                        dur       = $durSec
                        art       = $cachedArt
                        isCurrent = $isCurr
                    }
                    $hasArtFlag = if ($cachedArt) { '1' } else { '0' }
                    $sigParts += ($key + ':' + $status + ':' + $isCurr + ':' + $hasArtFlag)
                } catch {}
            }
        }

        # Evict stale art entries that are no longer active sessions
        $staleKeys = @()
        foreach ($k in $artByKey.Keys) {
            if (-not $activeKeys.ContainsKey($k)) { $staleKeys += $k }
        }
        foreach ($k in $staleKeys) {
            $artByKey.Remove($k)
            $artTriesByKey.Remove($k)
            $artConfirmedByKey.Remove($k)
        }

        if ($sessionPayloads.Count -eq 0) {
            if ($lastSig -ne 'none') {
                Emit @{ ok = $false; sessions = @() }
                $lastSig = 'none'
            }
        } else {
            $sig = [string]::Join(';;', $sigParts)
            $changed = ($sig -ne $lastSig)
            $now = [DateTime]::UtcNow
            if ($changed -or (($now - $lastEmit).TotalSeconds -ge 1)) {
                Emit @{ ok = $true; sessions = $sessionPayloads }
                $lastEmit = $now
            }
            $lastSig = $sig
            $lastError = ''
        }
    } catch {
        $message = $_.Exception.Message
        if ($message -ne $lastError) {
            Emit @{ ok = $false; err = $message }
            $lastError = $message
        }
        $lastSig = ''
    }
    Start-Sleep -Milliseconds 1000
}
