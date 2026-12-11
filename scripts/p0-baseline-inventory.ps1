#!/usr/bin/env pwsh
# P0 - Baseline inventory for the open-source release.
#
# Read-only audit of the workspace BEFORE any publication work: records every
# file's path, size, SHA-256 and classification (source / docs / test / data /
# artefact), so the release packages can be built against a known baseline and
# nothing is silently lost or altered.
#
# Writes only the report.

param(
    [string]$OutJson = "release/final/baseline-inventory.json"
)

$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path

# Directory prefixes excluded from the inventory: build output, dependencies,
# archives and local caches. They are recreated, not published.
$excluded = @(
    'node_modules', 'src-tauri\target', 'dist', '.git', '.eval', '.eval2',
    '.pytest_cache', '.tmp', '.cargo-tools', 'release'
)

function Test-Excluded([string]$rel) {
    foreach ($e in $excluded) {
        if ($rel -eq $e -or $rel.StartsWith("$e\")) { return $true }
    }
    return $false
}

# Map a path to the distribution package(s) it belongs to.
function Get-Package([string]$rel) {
    $source = $false
    $binary = $false

    # Never published: local archives, internal evaluation dirs, caches.
    if ($rel -match '^\.backup\\') { return @{ source = $false; binary = $false; note = 'local archive - not published' } }
    if ($rel -match '^data\\') { return @{ source = $false; binary = $false; note = 'dataset/models - not redistributed' } }
    if ($rel -match '\.tsbuildinfo$') { return @{ source = $false; binary = $false; note = 'build cache' } }
    if ($rel -match '^\.[^\\]+$') { return @{ source = $false; binary = $false; note = 'dotfile - review' } }

    # Source distribution: everything that builds the app.
    if ($rel -match '^(src|public|py|scripts|src-tauri)\\' -or
        $rel -match '^(package\.json|package-lock\.json|index\.html|vite\.config\.ts|vitest\.config\.ts|tsconfig.*\.json|requirements\.txt)$' -or
        $rel -match '\.md$' -or $rel -match '^LICENSE$' -or $rel -match '^NOTICE$') {
        $source = $true
    }

    # Binary distribution: compiled artefacts + docs, no build inputs.
    if ($rel -match '\.md$' -or $rel -match '^LICENSE$' -or $rel -match '^NOTICE$' -or
        $rel -match '^requirements\.txt$' -or
        $rel -match '^py\\nb_eeg\\' -or $rel -match '^scripts\\' -or
        $rel -match '^docs\\reuse\\' -or $rel -match '^docs\\demo\\') {
        $binary = $true
    }

    return @{ source = $source; binary = $binary; note = '' }
}

Write-Output "building baseline inventory of $repo ..."

$rows = @()
$files = Get-ChildItem -Recurse -File -Force | Sort-Object FullName
foreach ($f in $files) {
    $rel = [System.IO.Path]::GetRelativePath($repo, $f.FullName)
    if (Test-Excluded $rel) { continue }

    $pkg = Get-Package $rel
    $hash = (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower()
    $rows += [pscustomobject]@{
        path        = $rel -replace '\\', '/'
        bytes       = $f.Length
        sha256      = $hash
        modified    = $f.LastWriteTime.ToString('o')
        inSourcePkg = $pkg.source
        inBinaryPkg = $pkg.binary
        note        = $pkg.note
    }
}

# Protected artefacts that must survive unchanged.
$protected = @()
foreach ($p in @(
    @{ path = 'docs/nb002-baseline-17subjects.json'; why = 'published scientific baseline (BA 0.6546 / 0.6906)' },
    @{ path = 'docs/NB-002-E-FINAL-ACCEPTANCE.md'; why = 'NB-002-E acceptance report' },
    @{ path = 'docs/nb002e-stability-wallclock.json'; why = 'E1 30-minute stability evidence' },
    @{ path = 'docs/nb002e-scientific-audit.json'; why = 'E2 scientific audit evidence' },
    @{ path = 'release/SHA256SUMS.json'; why = 'NB-RELEASE-001 candidate manifest' },
    @{ path = '.backup/neurobridge-studio.good.exe'; why = 'preserved pre-fix binary' }
)) {
    $full = Join-Path $repo ($p.path -replace '/', '\')
    if (Test-Path $full) {
        $protected += [pscustomobject]@{
            path   = $p.path
            why    = $p.why
            bytes  = (Get-Item $full).Length
            sha256 = (Get-FileHash $full -Algorithm SHA256).Hash.ToLower()
        }
    }
}

$report = [pscustomobject]@{
    generatedAt   = (Get-Date).ToString('o')
    repository    = 'NeuroBridge'
    version       = (Get-Content package.json -Raw | ConvertFrom-Json).version
    gitPresent    = (Test-Path .git)
    fileCount     = $rows.Count
    totalBytes    = ($rows | Measure-Object bytes -Sum).Sum
    sourceFiles   = ($rows | Where-Object inSourcePkg).Count
    binaryFiles   = ($rows | Where-Object inBinaryPkg).Count
    protected     = $protected
    files         = $rows
}

New-Item -ItemType Directory -Force (Split-Path $OutJson -Parent) | Out-Null
$report | ConvertTo-Json -Depth 5 | Set-Content $OutJson -Encoding UTF8

Write-Output ""
Write-Output "files inventoried : $($rows.Count)"
Write-Output "total size        : $([math]::Round($report.totalBytes/1MB,2)) MB"
Write-Output "source package    : $($report.sourceFiles) files"
Write-Output "binary package    : $($report.binaryFiles) files"
Write-Output "git repository    : $($report.gitPresent)"
Write-Output "protected agents  : $($protected.Count)"
Write-Output "written           : $OutJson"
