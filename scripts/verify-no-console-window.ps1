# Verify the Python EEG sidecar creates NO visible window.
#
# Root cause of the original defect: the Tauri release build is a GUI-subsystem
# binary, so a console-subsystem child (python.exe) makes Windows allocate a new
# console window. The fix sets CREATE_NO_WINDOW on the spawn.
#
# This enumerates the Win32 windows owned by the sidecar process. A correctly
# fixed build shows zero visible windows.
#
# Read-only.

$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class NbWin {
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
}
"@ -ErrorAction SilentlyContinue

$sidecars = Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'nb_eeg' }

if (-not $sidecars) {
    Write-Output "NO_SIDECAR: the EEG service is not running (load a recording first)"
    exit 2
}

$result = @()
foreach ($sc in $sidecars) {
    $targetPid = [int]$sc.ProcessId
    $wins = @()

    $cb = [NbWin+EnumProc] {
        param($h, $l)
        $ownerPid = 0
        [NbWin]::GetWindowThreadProcessId($h, [ref]$ownerPid) | Out-Null
        if ($ownerPid -eq $targetPid) {
            $cls = New-Object System.Text.StringBuilder 256
            [NbWin]::GetClassNameW($h, $cls, 256) | Out-Null
            $txt = New-Object System.Text.StringBuilder 512
            [NbWin]::GetWindowTextW($h, $txt, 512) | Out-Null
            $script:wins += [pscustomobject]@{
                class   = $cls.ToString()
                title   = $txt.ToString()
                visible = [NbWin]::IsWindowVisible($h)
            }
        }
        return $true
    }
    $wins = @()
    [NbWin]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null

    $visible = @($wins | Where-Object { $_.visible })
    $result += [pscustomobject]@{
        pid           = $targetPid
        totalWindows  = $wins.Count
        visibleWindow = $visible.Count
        classes       = ($wins | ForEach-Object { $_.class }) -join ', '
    }
}

$result | Format-Table -AutoSize | Out-String | Write-Output

$anyVisible = ($result | Measure-Object visibleWindow -Sum).Sum
if ($anyVisible -eq 0) {
    Write-Output "PASS: sidecar created no visible window (CREATE_NO_WINDOW working)"
    exit 0
} else {
    Write-Output "FAIL: sidecar has $anyVisible visible window(s) -- the console window is back"
    exit 1
}
