#!/usr/bin/env pwsh
# R4 - Determine which MPL-2.0 crates are ACTUALLY compiled into the shipped
# binary versus pulled in only through proc-macro / build-script edges.
#
# Why this matters: `cargo tree -e normal` follows proc-macro dependencies, so
# tauri-utils (and therefore cssparser/selectors) appears in the "normal" tree
# even though those crates only ever run inside the compiler. MPL-2.0 imposes no
# obligation on the shipped program for code that is not distributed with it.
#
# Method: inspect the release binary for distinctive string constants from each
# crate. A crate whose symbols/strings are absent cannot be linked into it.
#
# Read-only.

param(
    [string]$Binary = "src-tauri\target\release\neurobridge-studio.exe",
    [string]$OutJson = "docs\r4-mpl-linkage.json"
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Binary)) { throw "release binary not found: $Binary" }
$bytes = [System.IO.File]::ReadAllBytes($Binary)
$text = [System.Text.Encoding]::Latin1.GetString($bytes)
Write-Output "binary: $Binary ($([math]::Round($bytes.Length / 1MB, 2)) MB)"

# Each entry: crate, and a string that would be embedded if it were linked.
# These are distinctive identifiers/error messages from the crate sources.
$markers = @(
    @{ crate = 'cssparser';            pattern = 'cssparser' },
    @{ crate = 'selectors';            pattern = 'selectors' },
    @{ crate = 'dtoa-short';           pattern = 'dtoa' },
    @{ crate = 'option-ext';           pattern = 'option-ext' },
    @{ crate = 'dom_query';            pattern = 'dom_query' },
    @{ crate = 'tauri-utils';          pattern = 'tauri-utils' },
    # Positive controls: these MUST be present if the scan is working.
    @{ crate = 'tauri';                pattern = 'tauri' },
    @{ crate = 'serde';                pattern = 'serde' }
)

$results = @()
foreach ($m in $markers) {
    $found = $text.IndexOf($m.pattern, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    $results += [pscustomobject]@{ crate = $m.crate; marker = $m.pattern; presentInBinary = $found }
    Write-Output ("  {0,-14} marker '{1}' -> {2}" -f $m.crate, $m.pattern, $(if ($found) { 'PRESENT' } else { 'absent' }))
}

# Cargo also records dependency metadata in the binary for some builds, so a
# string match alone is not proof of *code* linkage. Corroborate with the
# compiled artefact inventory: a crate with no .rlib in the release deps folder
# was never compiled for the release profile.
$depsDir = Join-Path (Split-Path $Binary -Parent) "deps"
$rlibs = @()
if (Test-Path $depsDir) {
    $rlibs = Get-ChildItem $depsDir -Filter "*.rlib" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name
}
Write-Output ""
Write-Output "release .rlib artifacts: $($rlibs.Count)"
foreach ($m in $markers) {
    $hit = $rlibs | Where-Object { $_ -like "$($m.crate)-*" }
    $found = [bool]$hit
    ($results | Where-Object { $_.crate -eq $m.crate }) | Add-Member -NotePropertyName compiledForRelease -NotePropertyValue $found -Force
    Write-Output ("  {0,-14} release rlib: {1}" -f $m.crate, $(if ($found) { 'YES' } else { 'no' }))
}

$report = [pscustomobject]@{
    generatedAt = (Get-Date).ToString('o')
    binary = $Binary
    binaryBytes = $bytes.Length
    rlibArtifacts = $rlibs.Count
    crates = $results
}
$report | ConvertTo-Json -Depth 5 | Set-Content -Path $OutJson -Encoding UTF8
Write-Output ""
Write-Output "written: $OutJson"
