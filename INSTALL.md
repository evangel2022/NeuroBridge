# INSTALL — NeuroBridge Studio 0.1.0 Developer Preview

This guide gets you from a fresh Windows 11 machine to a running BrainTwin with
real EEG replay. Expect **15–20 minutes**, most of it downloading.

If anything goes wrong, `python scripts/doctor.py` tells you exactly what is
missing.

---

## 1. What you need

| Requirement | Version | Why |
| --- | --- | --- |
| **Windows 11** | build 22000+ | The desktop shell is built and verified only for Windows 11 |
| **WebView2 Runtime** | any recent | Tauri renders the UI in it. Usually already present on Windows 11 |
| **Python** | 3.9+ (**3.11+ recommended**) | Runs the EEG processing service |
| **Node.js** | 20+ | Only if you build the UI from source |
| **Rust toolchain** | 1.77+ | Only if you build the desktop shell from source |
| **MSVC Build Tools** | C++ workload | Only if you build the desktop shell from source |
| **GPU / WebGL 2** | — | Renders the 3D brain (falls back gracefully if absent) |

> **You only need Node and Rust if you are building from source.** If you were
> given a packaged `neurobridge-studio.exe`, skip to §4.

### Check what you already have

```bash
python scripts/doctor.py
```

It prints one line per requirement with `OK`, `WARN` or `FAIL`, and tells you the
exact command to fix anything in `FAIL`.

Example of a machine that needs work:

```
[FAIL] WebView2 runtime: not detected — the Tauri desktop window cannot render without it
        fix: Install the Microsoft Edge WebView2 Evergreen Runtime from ...
[FAIL] package: scipy: not installed — required for Butterworth/notch filters, Welch PSD
        fix: python -m pip install -r requirements.txt
```

---

## 2. Install Python dependencies

From the project root:

```bash
python -m pip install -r requirements.txt
```

This installs `numpy`, `scipy`, `scikit-learn` and `pyedflib` — all
BSD-3-Clause.

**Verify:**

```bash
python scripts/doctor.py
```

Everything under "package:" should now read `[OK]`.

> **Multiple Pythons?** If you have several interpreters (conda, Store Python,
> a project venv), the app might not pick the one you just installed into. Point
> it explicitly:
>
> ```powershell
> $env:NEUROBRIDGE_PYTHON = "C:\path\to\your\python.exe"
> ```
>
> The app tries, in order: `NEUROBRIDGE_PYTHON` → a `runtime\python\` folder next
> to the app → the DSH-managed runtime → `python` on PATH. Each candidate is
> health-checked before use, so an interpreter without the packages is skipped
> rather than silently chosen.

---

## 3. Build from source (skip if you have the packaged .exe)

### WebView2

If `doctor.py` reports it missing, install the **Evergreen Runtime**:

<https://developer.microsoft.com/microsoft-edge/webview2/>

That is a normal per-user application install — nothing else about the system is
changed.

### Node dependencies and the desktop shell

```bash
npm install
npm run tauri:build
```

First build takes several minutes (Rust compiles ~220 crates).

Output: `src-tauri\target\release\neurobridge-studio.exe`

---

## 4. Run it

### Option A — the packaged application

Double-click `neurobridge-studio.exe`, or:

```powershell
.\neurobridge-studio.exe
```

### Option B — development mode with hot reload

```bash
npm run tauri:dev
```

### Option C — browser only (no real EEG)

```bash
npm run dev
```

The browser preview shows the full UI driven by the **synthetic** generator. Real
EDF replay and BCI classification require the desktop app, because they use the
Python service.

---

## 5. First run — what you should see

1. **Dashboard** loads immediately with a live synthetic EEG stream (8 channels,
   250 Hz).
2. Click **BrainTwin Studio** in the top navigation.
3. You should see a rotating anatomical brain with electrode markers.

If the 3D stage shows *"WebGL 2 is not available"*, the machine lacks hardware
acceleration. Everything except the 3D stage still works.

---

## 6. Add real EEG data

The app works without it (synthetic generator), but to see real replay:

```bash
python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
```

That downloads 4 files (~10 MB) and verifies each SHA-256 against the publisher's
list.

Then in the app: **BrainTwin Studio → EEG data source → Subject `S004`, Run `R03`
→ Load recording → Play**.

For the full dataset and how to train classifiers, see
[DATASET.md](DATASET.md) and
[EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md).

---

## 7. Troubleshooting

### "The EEG service is missing a Python package: 'X'"

The app found a Python but it lacks a dependency.

```bash
python -m pip install -r requirements.txt
```

If you have several Pythons, set `NEUROBRIDGE_PYTHON` (§2).

### "The configured Python interpreter did not run the EEG service"

`NEUROBRIDGE_PYTHON` points at something that is not Python. Fix or unset it:

```powershell
Remove-Item Env:NEUROBRIDGE_PYTHON
```

### "The EEG service stopped unexpectedly: …"

Read the "Python reported:" part of the message — it contains the last line of
the traceback. Then run `python scripts/doctor.py`.

### The app shows no recordings

`data/eegmmidb/` is empty. Run the fetch script (§6).

### "No trained model is available for Sxxx"

Classification needs a model for that subject. The release package deliberately
does not include trained models — see
[EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md) §3 to train them.
Replay and visualisation work regardless.

### Playback stops after ~2 minutes

A recording is ~123 seconds. Click **Play** to loop, or **Rewind** then **Play**.
This is a known limitation, documented in
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

### `cargo build` fails with "Access is denied"

The previously built `neurobridge-studio.exe` is still running and locks the
output file. Close the app, then rebuild.

---

## 8. Uninstalling

No installer writes to the registry. To remove everything:

1. Delete the application folder.
2. Delete `%LOCALAPPDATA%\studio.neurobridge.app` (WebView cache + preferences).
3. Optionally `python -m pip uninstall numpy scipy scikit-learn pyedflib` if you
   installed them solely for this project.
