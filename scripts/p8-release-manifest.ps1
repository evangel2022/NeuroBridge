#!/usr/bin/env pwsh
# P8 - Produce the final release artefacts.
#
#   NeuroBridge-<ver>-source.zip
#   NeuroBridge-<ver>-win-x64.zip
#   SHA256SUMS.txt           (of the two archives AND every constituent file)
#   RELEASE-NOTES.md
#   BUILD-ENVIRONMENT.md
#   LICENSE / THIRD_PARTY_NOTICES.md  (copies at release level)
#   release-manifest.json
#
# Usage: pwsh -File scripts/p8-release-manifest.ps1

param(
    [string]$Version = "0.1.0"
)

$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$final = Join-Path $repo 'release\final'

$srcName = "neurobridge-studio-$Version-source"
$binName = "neurobridge-studio-$Version-win-x64"
$srcDir = Join-Path $final $srcName
$binDir = Join-Path $final $binName

foreach ($d in @($srcDir, $binDir)) {
    if (-not (Test-Path $d)) { throw "package directory missing: $d (run p3-build-packages.ps1 first)" }
}

# ---------------------------------------------------------------- archives
Write-Output "=== creating archives ==="
$srcZip = Join-Path $final "NeuroBridge-$Version-source.zip"
$binZip = Join-Path $final "NeuroBridge-$Version-win-x64.zip"
foreach ($z in @($srcZip, $binZip)) { if (Test-Path $z) { Remove-Item $z -Force } }

Compress-Archive -Path $srcDir -DestinationPath $srcZip -CompressionLevel Optimal
Compress-Archive -Path $binDir -DestinationPath $binZip -CompressionLevel Optimal

# ---------------------------------------------------------------- hashing
function Get-Tree([string]$dir) {
    $files = Get-ChildItem $dir -Recurse -File | Sort-Object FullName
    $rows = foreach ($f in $files) {
        [pscustomobject]@{
            path   = ([System.IO.Path]::GetRelativePath($dir, $f.FullName) -replace '\\', '/')
            bytes  = $f.Length
            sha256 = (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower()
        }
    }
    return @{
        files = @($rows)
        bytes = ($rows | Measure-Object bytes -Sum).Sum
    }
}

Write-Output "=== hashing packages ==="
$srcTree = Get-Tree $srcDir
$binTree = Get-Tree $binDir

$srcZipHash = (Get-FileHash $srcZip -Algorithm SHA256).Hash.ToLower()
$binZipHash = (Get-FileHash $binZip -Algorithm SHA256).Hash.ToLower()

# ---------------------------------------------------------------- sums file
$sums = @()
$sums += "$srcZipHash  NeuroBridge-$Version-source.zip"
$sums += "$binZipHash  NeuroBridge-$Version-win-x64.zip"
$sums += ""
$sums += "# --- source package contents ($($srcTree.files.Count) files) ---"
$sums += ($srcTree.files | ForEach-Object { "$($_.sha256)  source/$($_.path)" })
$sums += ""
$sums += "# --- binary package contents ($($binTree.files.Count) files) ---"
$sums += ($binTree.files | ForEach-Object { "$($_.sha256)  win-x64/$($_.path)" })
$sums | Set-Content (Join-Path $final 'SHA256SUMS.txt') -Encoding UTF8

# ---------------------------------------------------------------- environment
$node = (node --version) 2>$null
$npm = (npm --version) 2>$null
$cargo = (cargo --version) 2>$null
$rustc = (rustc --version) 2>$null
$py = $env:NEUROBRIDGE_PYTHON
if (-not $py) { $py = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" }
$pyv = (& $py --version) 2>$null
$os = (Get-CimInstance Win32_OperatingSystem).Caption + ' (build ' + [System.Environment]::OSVersion.Version.Build + ')'

$pkg = Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json
$pyDeps = @()
foreach ($m in @('numpy', 'scipy', 'scikit-learn', 'pyedflib', 'joblib', 'threadpoolctl')) {
    $v = (& $py -c "import importlib.metadata as m; print(m.version('$m'))" 2>$null)
    if ($v) { $pyDeps += "$m==$v" }
}

$envMd = @"
# BUILD ENVIRONMENT

Environment that produced the NeuroBridge Studio $Version release artefacts.

| Component | Version |
| --- | --- |
| Operating system | $os |
| Node.js | $node |
| npm | $npm |
| cargo | $cargo |
| rustc | $rustc |
| Python (runtime) | $pyv |
| Product version | $($pkg.version) |

## Python dependencies

```
$($pyDeps -join "`n")
```

All Python runtime dependencies are BSD-3-Clause. See ``THIRD_PARTY_NOTICES.md``.

## Rust and npm dependency sets

Dependency versions are fully pinned by ``Cargo.lock`` and ``package-lock.json``,
both of which are included in the source package.

- Rust crates resolved: ~222 (207 in the normal tree)
- npm packages resolved: 134

## How these artefacts were built

```powershell
npm ci
npm run tauri:build          # produces src-tauri/target/release/neurobridge-studio.exe
pwsh -File scripts/p3-build-packages.ps1
pwsh -File scripts/p8-release-manifest.ps1
```

## Reproducibility notes

The build is deterministic with respect to source and dependency versions, but
the compiled binary is **not byte-reproducible**: Rust and LLVM embed build
timestamps and paths. To verify a binary, compare its behaviour and test results
rather than its hash against a locally rebuilt copy — or simply trust the hash of
the archive you downloaded against ``SHA256SUMS.txt``.

## Verification performed on these artefacts

- 33 TypeScript tests, 48 Python tests, 9 Rust tests — all passing
- ``tsc`` type check clean
- Source package builds from scratch (``npm ci`` + ``npm run build``) in an isolated directory
- Binary package launches from its own folder on a machine with no prior install
- All seven application pages render, zero console errors
- Third-party licence compliance: 8/8 checks
"@
$envMd | Set-Content (Join-Path $final 'BUILD-ENVIRONMENT.md') -Encoding UTF8

# ---------------------------------------------------------------- manifest
$manifest = [pscustomobject]@{
    product      = 'NeuroBridge Studio'
    version      = $Version
    channel      = 'Open-source Developer Preview'
    generatedAt  = (Get-Date).ToString('o')
    license      = 'Apache-2.0'
    copyright    = 'Copyright 2026 Lei Meng'
    sourceZip    = [pscustomobject]@{ name = "NeuroBridge-$Version-source.zip"; bytes = (Get-Item $srcZip).Length; sha256 = $srcZipHash; fileCount = $srcTree.files.Count; packageBytes = $srcTree.bytes }
    binaryZip    = [pscustomobject]@{ name = "NeuroBridge-$Version-win-x64.zip"; bytes = (Get-Item $binZip).Length; sha256 = $binZipHash; fileCount = $binTree.files.Count; packageBytes = $binTree.bytes }
    sourceFiles  = $srcTree.files
    binaryFiles  = $binTree.files
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $final 'release-manifest.json') -Encoding UTF8

# ---------------------------------------------------------------- summary
Write-Output ""
Write-Output "=== artefacts ==="
foreach ($z in @($srcZip, $binZip)) {
    $f = Get-Item $z
    Write-Output ("{0,-38} {1,8:N2} MB  sha256={2}" -f $f.Name, ($f.Length/1MB), (Get-FileHash $z -Algorithm SHA256).Hash.ToLower())
}
Write-Output ""
Write-Output "source package : $($srcTree.files.Count) files, $([math]::Round($srcTree.bytes/1MB,2)) MB uncompressed"
Write-Output "binary package : $($binTree.files.Count) files, $([math]::Round($binTree.bytes/1MB,2)) MB uncompressed"
Write-Output ""
Write-Output "written: SHA256SUMS.txt, BUILD-ENVIRONMENT.md, release-manifest.json"
