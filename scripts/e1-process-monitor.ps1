# Monitor the app and sidecar every 30 s during the E1 run.
# Records process presence, memory and handle counts so a crash or leak is
# attributable even if the Playwright harness itself dies.

param(
    [int]$Minutes = 32,
    [string]$OutFile = "docs\nb002e-process-monitor.csv"
)

$deadline = (Get-Date).AddMinutes($Minutes)
$rows = @()
$i = 0

Write-Output "monitoring for $Minutes minutes -> $OutFile"

while ((Get-Date) -lt $deadline) {
    $i++
    $app = Get-Process -Name 'neurobridge-studio' -ErrorAction SilentlyContinue
    $sidecar = Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'nb_eeg' } |
        ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
    $webviews = Get-Process -Name 'msedgewebview2' -ErrorAction SilentlyContinue

    $row = [pscustomobject]@{
        at                = (Get-Date).ToString('HH:mm:ss')
        appRunning        = [bool]$app
        appMb             = if ($app) { [math]::Round($app.WorkingSet64 / 1MB, 1) } else { 0 }
        appHandles        = if ($app) { $app.HandleCount } else { 0 }
        appThreads        = if ($app) { $app.Threads.Count } else { 0 }
        sidecarRunning    = [bool]$sidecar
        sidecarMb         = if ($sidecar) { [math]::Round(($sidecar | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1) } else { 0 }
        sidecarHandles    = if ($sidecar) { ($sidecar | Measure-Object HandleCount -Sum).Sum } else { 0 }
        sidecarCount      = ($sidecar | Measure-Object).Count
        webviewProcs      = ($webviews | Measure-Object).Count
        webviewMb         = if ($webviews) { [math]::Round(($webviews | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1) } else { 0 }
    }
    $rows += $row

    if (-not $row.appRunning) {
        Write-Output "[$($row.at)] APP NOT RUNNING  <-- crash detected at sample $i"
    }
    if ($row.sidecarCount -gt 1) {
        Write-Output "[$($row.at)] WARNING: $($row.sidecarCount) sidecar processes (expected 1)"
    }

    Start-Sleep -Seconds 30
}

$rows | Export-Csv -Path $OutFile -NoTypeInformation -Encoding UTF8
Write-Output "written: $OutFile ($($rows.Count) samples)"
Write-Output "app ran for $((($rows | Where-Object appRunning).Count * 30) / 60) minutes of $Minutes"
Write-Output "sidecar max MB: $(($rows | Measure-Object sidecarMb -Maximum).Maximum)"
Write-Output "app handles start -> end: $(($rows[0]).appHandles) -> $(($rows[-1]).appHandles)"
Write-Output "app MB start -> end: $(($rows[0]).appMb) -> $(($rows[-1]).appMb)"
