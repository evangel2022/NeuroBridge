#!/usr/bin/env pwsh
# R4 - Classify every third-party Rust crate as LINKED INTO THE SHIPPED BINARY or
# BUILD/PROC-MACRO ONLY, and flag any copyleft crate that is actually linked.
#
# The distinction matters for the release review: MPL-2.0 crates used only at
# build time do not impose obligations on the shipped program, while an MPL crate
# linked into it does (file-level copyleft on the crate's own files).
#
# Read-only: uses `cargo tree`, writes only the JSON/CSV report.

param(
    [string]$Manifest = "src-tauri\Cargo.toml",
    [string]$OutJson = "docs\r4-rust-licenses.json"
)

$ErrorActionPreference = 'Stop'

Write-Output "Resolving the normal (linked) dependency tree..."
$normalTree = cargo tree --manifest-path $Manifest -e normal --prefix none --no-dedupe 2>$null
$normalCrates = @{}
foreach ($line in $normalTree) {
    if ($line -match '^([A-Za-z0-9_\-.]+) v([0-9][^\s]*)') {
        $normalCrates["$($matches[1]) $($matches[2])"] = $true
    }
}

Write-Output "Resolving the full tree (normal + build + dev)..."
$fullTree = cargo tree --manifest-path $Manifest --prefix none --no-dedupe 2>$null
$fullCrates = @{}
foreach ($line in $fullTree) {
    if ($line -match '^([A-Za-z0-9_\-.]+) v([0-9][^\s]*)') {
        $fullCrates["$($matches[1]) $($matches[2])"] = $true
    }
}

Write-Output "  linked (normal): $($normalCrates.Count)"
Write-Output "  total (all kinds): $($fullCrates.Count)"

# Look up licence text for each crate from the local registry cache.
$registry = Join-Path $env:USERPROFILE ".cargo\registry\src"
$licenceByName = @{}
foreach ($dir in (Get-ChildItem $registry -Directory -ErrorAction SilentlyContinue)) {
    foreach ($pkg in (Get-ChildItem $dir.FullName -Directory -ErrorAction SilentlyContinue)) {
        $toml = Join-Path $pkg.FullName "Cargo.toml"
        if (-not (Test-Path $toml)) { continue }
        $content = Get-Content $toml -Raw -ErrorAction SilentlyContinue
        if ($content -match '(?m)^license\s*=\s*"([^"]+)"') {
            $licenceByName[$pkg.Name] = $matches[1]
        }
    }
}

$copyleftPattern = 'GPL|SSPL|EUPL|MPL|CDDL|OSL|CPAL'
$rows = @()
foreach ($key in $fullCrates.Keys) {
    $parts = $key -split ' ', 2
    $name = $parts[0]
    $lic = $licenceByName[($key -replace ' ', '-' -replace '\s*\(.*$', '')]
    if (-not $lic) { $lic = 'UNKNOWN' }
    $linked = $normalCrates.ContainsKey($key)
    $copyleft = $lic -match $copyleftPattern
    $rows += [pscustomobject]@{
        crate      = $name
        version    = $parts[1]
        license    = $lic
        linked     = $linked
        copyleft   = $copyleft
    }
}

$linkedCopyleft = $rows | Where-Object { $_.copyleft -and $_.linked }
$buildCopyleft = $rows | Where-Object { $_.copyleft -and -not $_.linked }

Write-Output ""
Write-Output "=== copyleft crates LINKED into the shipped binary ==="
if ($linkedCopyleft) {
    $linkedCopyleft | Sort-Object crate | Format-Table crate, version, license -AutoSize | Out-String | Write-Output
} else {
    Write-Output "  none"
}

Write-Output "=== copyleft crates used at BUILD time only (not shipped) ==="
if ($buildCopyleft) {
    $buildCopyleft | Sort-Object crate | Format-Table crate, version, license -AutoSize | Out-String | Write-Output
} else {
    Write-Output "  none"
}

$unknown = $rows | Where-Object { $_.license -eq 'UNKNOWN' }
Write-Output "=== crates with no licence metadata in the local cache: $($unknown.Count) ==="

$report = [pscustomobject]@{
    generatedAt = (Get-Date).ToString('o')
    linkedCrates = ($rows | Where-Object linked).Count
    totalCrates = $rows.Count
    linkedCopyleft = @($linkedCopyleft)
    buildOnlyCopyleft = @($buildCopyleft)
    unknownLicense = @($unknown)
    verdict = if ($linkedCopyleft.Count -eq 0) { 'PASS' } else { 'NON-PERMISSIVE CRATE LINKED' }
}
$report | ConvertTo-Json -Depth 6 | Set-Content -Path $OutJson -Encoding UTF8
Write-Output ""
Write-Output "verdict: $($report.verdict)"
Write-Output "written: $OutJson"
