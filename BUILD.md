# BUILD — building NeuroBridge Studio from source

This document covers building the desktop application yourself, running the test
suites, and verifying that a build is sound.

If you only want to *run* the app, see [INSTALL.md](INSTALL.md). If you just want
to try it quickly, see [QUICKSTART.md](QUICKSTART.md).

---

## 1. Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| **Node.js** | 20+ (verified on 26.13.0) | Frontend build and tests |
| **npm** | 10+ (verified on 11.20.0) | Dependency install |
| **Rust** | 1.77.2+ (verified on 1.100.0) | Desktop shell |
| **MSVC Build Tools** | C++ workload | Rust linker on Windows |
| **Python** | 3.9+ (3.11+ recommended) | EEG service; **not** needed to compile |
| **WebView2 Runtime** | any recent | Rendering at runtime |

Rust's `rust-version` is enforced by Cargo, so an older toolchain fails with a
clear message rather than a confusing compile error.

Check everything at once:

```powershell
python scripts\doctor.py
```

---

## 2. Build

```powershell
npm install
npm run tauri:build
```

Output: `src-tauri\target\release\neurobridge-studio.exe`

The first build compiles ~220 Rust crates and takes several minutes. Subsequent
builds are incremental.

### Frontend only

```powershell
npm run build        # type-checks with tsc -b, then bundles with Vite → dist/
```

### Development with hot reload

```powershell
npm run tauri:dev
```

---

## 3. Python side

The EEG service is plain Python; there is no compilation step. Dependencies:

```powershell
python -m pip install -r requirements.txt
```

At runtime the app locates an interpreter in this order:

1. `%NEUROBRIDGE_PYTHON%`
2. `runtime\python\python.exe` next to the executable
3. the DeepSeek Harness managed runtime, if present
4. `python`, then `py`, on `PATH`

Each candidate is **health-probed** before being accepted, so an interpreter that
is present but lacks `scipy`/`sklearn`/`pyedflib` is skipped rather than silently
used.

---

## 4. Tests

### TypeScript / frontend

```powershell
npm test                  # 33 tests
npx tsc -p tsconfig.app.json --noEmit   # type check only
```

Covers the EDF/EDF+ parser (cross-checked against pyedflib values), the synthetic
generator, and the replay transport.

### Python

```powershell
cd py
python -m pytest tests -q # 48 tests
```

Covers preprocessing, epoching, CSP+LDA, leakage guards, calibration and replay
integration. The tests use a plain `tempfile` directory rather than pytest's
`tmp_path` fixture, because `%TEMP%\pytest-of-<user>` is not writable on some
Windows installations and the fixture then fails at setup.

### Rust

```powershell
cargo test --manifest-path src-tauri\Cargo.toml   # 9 tests
```

Covers the sidecar bridge protocol and the startup error diagnostics.

### Total: 90 automated tests

```powershell
npm test
python -m pytest py\tests -q
cargo test --manifest-path src-tauri\Cargo.toml
```

---

## 5. Desktop end-to-end verification

These scripts drive the **real** application over the Chrome DevTools Protocol, so
they need a running app with a debugging port.

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9390"
.\src-tauri\target\release\neurobridge-studio.exe
```

Then, in another terminal:

| Script | What it verifies |
| --- | --- |
| `node scripts/verify-rc-package.cjs 9390` | Package runs, service reachable, all 7 pages |
| `node scripts/e3-desktop-e2e.cjs 9390` | Full chain: EDF → DSP → CSP/LDA → overlay → UI, transport controls, rejection |
| `node scripts/e3b-interruption-recovery.cjs 9390` | Sidecar kill → clean error → automatic respawn |
| `node scripts/e4-performance-audit.cjs 9390` | Latency percentiles, render rate, memory |
| `node scripts/e4b-update-rate.cjs 9390` | EEG update rate measured at the source |
| `node scripts/e1-stability-wallclock.cjs 9390 30` | Real 30-minute stability run |

> `e1-stability-wallclock.cjs` takes the port then the number of minutes, and
> genuinely runs for that long. Do not substitute a frame-count equivalent.

---

## 6. Reproducing the scientific results

The trained models are not distributed. To generate them and confirm the
published numbers:

```powershell
python scripts\fetch_eegmmidb.py --subjects 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16 --runs R03,R07,R11
cd py
python -m nb_eeg.experiment --output ..\docs\rerun.json
```

Expected: cross-session balanced accuracy **0.6546**, within-run **0.6906**.

Then run the scientific audit, which actively tries to find leakage:

```powershell
python py\e2_scientific_audit.py    # expect 11/11 PASS
```

Full procedure and configuration: [EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md).

---

## 7. Building the release packages

```powershell
pwsh -File scripts\p3-build-packages.ps1
```

Produces under `release/final/`:

- `neurobridge-studio-0.1.0-source/` + `NeuroBridge-0.1.0-source.zip`
- `neurobridge-studio-0.1.0-win-x64/` + `NeuroBridge-0.1.0-win-x64.zip`

Manifests and hashes are produced by `scripts\make-rc-manifest.ps1` and
`scripts\p8-release-manifest.ps1`.

---

## 8. Project layout

```
src/                  React UI
  core/eeg/           EDF parser, bridge client, replay controller, frame adapter
  core/sim/           deterministic synthetic EEG generator
  components/         UI components (brain scene, panels, charts)
  pages/              the seven routes
py/nb_eeg/            EEG service: datasets, processing, epochs, classifier,
                      calibration, experiment, replay, service
py/tests/             Python test suite
src-tauri/            Rust shell + Python sidecar bridge
scripts/              diagnostics, audits, verification, packaging
docs/                 reports, provenance, screenshots
public/models/        brain.glb (CC BY 4.0, see THIRD_PARTY_NOTICES.md)
```

---

## 9. Troubleshooting the build

### `cargo build` fails with "Access is denied" (os error 5)

The previous `neurobridge-studio.exe` is still running and holds the output file.
Close the app, then rebuild.

### `tsc` errors after switching TypeScript versions

TypeScript 7 removed `baseUrl`; path aliases are expressed with
`"paths": { "@/*": ["./src/*"] }` only.

### Release build fails with a CSP / WebAssembly error

The release CSP needs `'wasm-unsafe-eval'` and `asset:` sources. These are already
set in `src-tauri/tauri.conf.json`.

### The app starts but shows no recordings

Expected on a fresh clone — the dataset is not distributed. Run the fetch script
(DATASET.md §3). The UI states this explicitly instead of showing empty menus.
