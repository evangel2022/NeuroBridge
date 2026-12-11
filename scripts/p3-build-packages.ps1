#!/usr/bin/env pwsh
# P3/P4/P8 - Build the two release artefacts.
#
#   release/final/neurobridge-studio-0.1.0-win-x64/ .. binary package
#   release/final/neurobridge-studio-0.1.0-source/ ... source package
#   release/final/NeuroBridge-0.1.0-win-x64.zip
#   release/final/NeuroBridge-0.1.0-source.zip
#
# Nothing in the existing RC (release/neurobridge-studio-0.1.0-win-x64) is
# modified: both packages are assembled fresh under release/final/.
#
# Usage: pwsh -File scripts/p3-build-source-package.ps1

param(
    [string]$Version = "0.1.0",
    [switch]$SkipZip
)

$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$final = Join-Path $repo 'release\final'

$srcName = "neurobridge-studio-$Version-source"
$binName = "neurobridge-studio-$Version-win-x64"
$srcDir = Join-Path $final $srcName
$binDir = Join-Path $final $binName

Write-Output "=== preparing $final ==="
New-Item -ItemType Directory -Force $final | Out-Null
foreach ($d in @($srcDir, $binDir)) {
    if (Test-Path $d) { Remove-Item $d -Recurse -Force }
    New-Item -ItemType Directory -Force $d | Out-Null
}

# ---------------------------------------------------------------- helpers
function Copy-Tree([string]$from, [string]$to) {
    New-Item -ItemType Directory -Force $to | Out-Null
    $items = Get-ChildItem $from -Force
    foreach ($item in $items) {
        $target = Join-Path $to $item.Name
        if ($item.PSIsContainer) {
            Copy-Tree $item.FullName $target
        } else {
            Copy-Item $item.FullName $target -Force
        }
    }
}

# Files/dirs that must never ship FROM THE REPOSITORY ROOT.
# NOTE: these are matched against top-level repository entries only for the
# source package. For the binary package the RC is copied wholesale and only
# genuinely disposable entries are pruned -- an earlier version applied this
# list recursively and deleted dist/ (the compiled UI + brain model) from the
# binary package, silently shrinking it from 95 to 81 files.
$excludeRootNames = @(
    'node_modules', 'target', '.git', '.backup', '.eval', '.eval2',
    '.pytest_cache', '__pycache__', '.tmp', '.cargo-tools', 'release', 'data',
    '.webview2-profile'
)
$excludeAnywhereNames = @('node_modules', 'target', '.git', '.backup', '.eval', '.eval2', '.pytest_cache', '__pycache__', '.webview2-profile', '.tmp')

function Test-Excluded([string]$name) {
    foreach ($s in @('.pyc', '.pyo', '.log', '.map', '.tsbuildinfo')) {
        if ($name.EndsWith($s)) { return $true }
    }
    return $false
}

# ============================================================ SOURCE PACKAGE
Write-Output ""
Write-Output "=== assembling SOURCE package ==="

$sourceRoots = @('src', 'py', 'scripts', 'src-tauri', 'public', 'docs')
foreach ($root in $sourceRoots) {
    $from = Join-Path $repo $root
    if (-not (Test-Path $from)) { continue }
    Copy-Tree $from (Join-Path $srcDir $root)

    # Prune excluded entries recursively.
    Get-ChildItem (Join-Path $srcDir $root) -Recurse -Force -Directory -ErrorAction SilentlyContinue |
        Where-Object { $excludeAnywhereNames -contains $_.Name } |
        Sort-Object { $_.FullName.Length } -Descending |
        ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }

    Get-ChildItem (Join-Path $srcDir $root) -Recurse -Force -File -ErrorAction SilentlyContinue |
        Where-Object { (Test-Excluded $_.Name) } |
        ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }
}

# Remove build configuration that only exists for this machine's dev flow.
Get-ChildItem $srcDir -Recurse -Force -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\.env' } |
    ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }

$rootFiles = @(
    'package.json', 'package-lock.json', 'index.html',
    'vite.config.ts', 'vitest.config.ts',
    'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json',
    'requirements.txt', '.gitignore',
    'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md',
    'README.md', 'README.zh-CN.md',
    'INSTALL.md', 'QUICKSTART.md', 'DATASET.md',
    'SCIENTIFIC-LIMITATIONS.md', 'EXPERIMENT-REPRODUCIBILITY.md',
    'KNOWN-LIMITATIONS.md', 'BUILD.md', 'SECURITY.md', 'CHANGELOG.md'
)
foreach ($f in $rootFiles) {
    $p = Join-Path $repo $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $srcDir $f) -Force }
    else { Write-Output "  (skipped, not present: $f)" }
}

# License audit evidence (small, useful, contains no machine paths)
$docsToInclude = @('R4-LICENCE-REVIEW.md', 'r4-rust-licenses.json', 'r4-mpl-linkage.json', 'r4-python-licenses.json', 'transitive-licenses.json')
foreach ($d in $docsToInclude) {
    $p = Join-Path $repo (Join-Path 'docs' $d)
    if (Test-Path $p) { Copy-Item $p (Join-Path $srcDir "docs\$d") -Force }
}

# Screenshots referenced by the README are already inside docs/.

# ============================================================ BINARY PACKAGE
Write-Output ""
Write-Output "=== assembling BINARY package ==="

$rcDir = Join-Path $repo "release\neurobridge-studio-$Version-win-x64"
if (-not (Test-Path $rcDir)) { throw "release candidate not found: $rcDir" }

Copy-Tree $rcDir $binDir

# Overlay the CURRENT build. The RC snapshot predates the licence work (the
# About panel gained the copyright line), so a package assembled purely from the
# RC would ship stale UI. Always take the freshly compiled artefacts when present.
$freshExe = Join-Path $repo 'src-tauri\target\release\neurobridge-studio.exe'
if (Test-Path $freshExe) {
    Copy-Item $freshExe (Join-Path $binDir 'neurobridge-studio.exe') -Force
    Write-Output "  overlaid fresh binary: src-tauri\target\release\neurobridge-studio.exe"
}
$freshDist = Join-Path $repo 'dist'
if (Test-Path $freshDist) {
    $distTarget = Join-Path $binDir 'dist'
    if (Test-Path $distTarget) { Remove-Item $distTarget -Recurse -Force }
    Copy-Item $freshDist $distTarget -Recurse -Force
    # Source maps are not shipped (large, no runtime value).
    Get-ChildItem $distTarget -Recurse -Filter '*.map' -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue
    Write-Output "  overlaid fresh UI: dist/"
}

# The RC layout already excludes data, models, source maps and caches.
# Refresh every documentation file in the binary package from the repository
# root, so the package cannot ship a stale copy.
#
# The package is assembled from the NB-RELEASE-001 snapshot, whose README predates
# the bilingual rewrite and the developer-info header. Copying only LICENSE/NOTICE
# left the bundled README out of date -- a package that documents an older project
# than the one it contains.
$binDocs = @(
    'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md',
    'README.md', 'README.zh-CN.md',
    'INSTALL.md', 'QUICKSTART.md', 'BUILD.md', 'SECURITY.md', 'CHANGELOG.md',
    'DATASET.md', 'SCIENTIFIC-LIMITATIONS.md', 'EXPERIMENT-REPRODUCIBILITY.md',
    'KNOWN-LIMITATIONS.md', 'requirements.txt'
)
foreach ($f in $binDocs) {
    $p = Join-Path $repo $f
    if (Test-Path $p) {
        Copy-Item $p (Join-Path $binDir $f) -Force
    } else {
        Write-Output "  WARNING: binary package is missing required doc: $f"
    }
}
# The KNOWN-LIMITATIONS.md in docs/ was a divergent duplicate and has been removed;
# ensure no stale copy lingers inside the package.
$staleKnown = Join-Path $binDir 'docs\KNOWN-LIMITATIONS.md'
if (Test-Path $staleKnown) { Remove-Item $staleKnown -Force }

# Remove anything that must never be in a binary package.
# Only genuinely disposable directories -- NOT dist/ (compiled UI + brain model).
Get-ChildItem $binDir -Recurse -Force -Directory -ErrorAction SilentlyContinue |
    Where-Object { $excludeAnywhereNames -contains $_.Name } |
    Sort-Object { $_.FullName.Length } -Descending |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }

Get-ChildItem $binDir -Recurse -Force -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in @('.map', '.pyc', '.pyo', '.log') -or $_.Name -match '^rc-.*\.txt$' } |
    ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }

# ---------------------------------------------------------------- summary
function Show-Package([string]$dir, [string]$label) {
    $files = Get-ChildItem $dir -Recurse -File -Force
    $bytes = ($files | Measure-Object Length -Sum).Sum
    Write-Output ("{0,-8} {1,5} files  {2,8:N2} MB  {3}" -f $label, $files.Count, ($bytes / 1MB), $dir)
}
Write-Output ""
Show-Package $srcDir 'SOURCE'
Show-Package $binDir 'BINARY'

# ---------------------------------------------------------------- zip
if (-not $SkipZip) {
    Write-Output ""
    Write-Output "=== creating archives ==="
    $srcZip = Join-Path $final "NeuroBridge-$Version-source.zip"
    $binZip = Join-Path $final "NeuroBridge-$Version-win-x64.zip"
    foreach ($z in @($srcZip, $binZip)) { if (Test-Path $z) { Remove-Item $z -Force } }

    Compress-Archive -Path $srcDir -DestinationPath $srcZip -CompressionLevel Optimal
    Compress-Archive -Path $binDir -DestinationPath $binZip -CompressionLevel Optimal

    foreach ($z in @($srcZip, $binZip)) {
        $f = Get-Item $z
        Write-Output ("{0,-40} {1,8:N2} MB  sha256={2}" -f $f.Name, ($f.Length / 1MB), (Get-FileHash $z -Algorithm SHA256).Hash.ToLower())
    }
}

Write-Output ""
Write-Output "done."
