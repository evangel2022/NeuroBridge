#!/usr/bin/env pwsh
# R7 - Build the release-candidate manifest: SHA-256 for every packaged file,
# total size, and the build environment that produced it.
#
# Read-only with respect to the package; writes only the manifest files.

param(
    [string]$Root = "release\neurobridge-studio-0.1.0-win-x64",
    [string]$OutJson = "release\SHA256SUMS.json",
    [string]$OutText = "release\SHA256SUMS.txt"
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Root)) { throw "package directory not found: $Root" }

Write-Output "hashing $Root ..."
$files = Get-ChildItem $Root -Recurse -File |
    Where-Object { $_.FullName -notmatch '\\\.webview2-profile\\' } |
    Sort-Object FullName

$rows = @()
foreach ($f in $files) {
    $rel = [System.IO.Path]::GetRelativePath((Resolve-Path $Root), $f.FullName) -replace '\\', '/'
    $rows += [pscustomobject]@{
        path   = $rel
        bytes  = $f.Length
        sha256 = (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower()
    }
}

$totalBytes = ($rows | Measure-Object bytes -Sum).Sum

# Build environment, captured so the package can be reproduced.
$nodeVersion = (node --version) 2>$null
$npmVersion = (npm --version) 2>$null
$cargoVersion = (cargo --version) 2>$null
$rustcVersion = (rustc --version) 2>$null
$pyExe = $env:NEUROBRIDGE_PYTHON
if (-not $pyExe) { $pyExe = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" }
$pyVersion = (& $pyExe --version) 2>$null

$manifest = [pscustomobject]@{
    product      = "NeuroBridge Studio"
    version      = (Get-Content package.json -Raw | ConvertFrom-Json).version
    channel      = "Developer Preview"
    builtAt      = (Get-Date).ToString('o')
    platform     = "Windows 11 x64"
    totalBytes   = $totalBytes
    totalMB      = [math]::Round($totalBytes / 1MB, 2)
    fileCount    = $rows.Count
    environment  = [pscustomobject]@{
        node   = $nodeVersion
        npm    = $npmVersion
        cargo  = $cargoVersion
        rustc  = $rustcVersion
        python = $pyVersion
    }
    files        = $rows
}

$manifest | ConvertTo-Json -Depth 5 | Set-Content $OutJson -Encoding UTF8

# sha256sum-compatible text file for easy verification.
$lines = $rows | ForEach-Object { "$($_.sha256)  $($_.path)" }
$lines | Set-Content $OutText -Encoding UTF8

Write-Output ""
Write-Output "$($rows.Count) files, $([math]::Round($totalBytes/1MB,2)) MB"
Write-Output "written: $OutJson"
Write-Output "written: $OutText"
Write-Output ""
Write-Output "largest files:"
$rows | Sort-Object bytes -Descending | Select-Object -First 5 |
    ForEach-Object { "  {0,10:N0} B  {1}" -f $_.bytes, $_.path }
