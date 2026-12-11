# CHANGELOG

All notable changes to NeuroBridge Studio. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.1.0] — 2026-12-11

First public open-source release. **Developer Preview** — the API, file formats
and UI are not yet stable.

### Added

- **Interactive 3D brain digital twin**: 19-structure anatomical model
  (BodyParts3D, CC BY 4.0) with orbit/zoom/pan, structure picking, anatomy tree,
  hide/isolate, and six named anatomical views.
- **Real EEG replay**: loads PhysioNet EDF/EDF+ recordings, runs in-house
  preprocessing (notch, zero-phase band-pass, re-reference, artifact detection),
  and drives the 3D overlay from measured band power at 20 Hz.
- **In-house EDF/EDF+ parser** (`src/core/eeg/edf.ts`) handling per-signal header
  layout, the BCI2000 two-char-per-int16 annotation packing, non-16-bit channels
  and dot-padded labels. Cross-checked against pyedflib in the test suite.
- **BCI classification**: per-subject CSP + shrinkage LDA for left-fist vs
  right-fist motor imagery, with a **rejection / abstain** state when the decision
  margin is low.
- **Python EEG service** (`py/nb_eeg/`) as a separate local process, bridged to
  the Rust shell over stdin/stdout JSON. Heavy processing never blocks the UI.
- **Frequency analysis**: Welch PSD, five band powers, per-channel comparison.
- **Signal lab**, **electrode explorer**, **experiment center**, **settings**.
- **Environment diagnostic** (`scripts/doctor.py`) — read-only, actionable output.
- **Dataset tooling** (`scripts/fetch_eegmmidb.py`) with SHA-256 verification
  against the publisher's checksum list.
- **Scientific audit** (`py/e2_scientific_audit.py`) — 11 adversarial checks for
  data leakage and misreporting.
- **Documentation**: bilingual README, INSTALL, QUICKSTART, DATASET, BUILD,
  SECURITY, scientific limitations, reproducibility guide.
- **Licensing**: Apache-2.0 with `LICENSE` and `NOTICE`.

### Scientific results

| Metric | Value |
| --- | --- |
| Cross-session balanced accuracy | **0.6546** (16 subjects, 600 trials) |
| Within-run balanced accuracy | 0.6906 *(weak evidence)* |
| Research target | ≥ 0.70 — **not reached** |
| Individually significant subjects | 3 of 16 |

The 0.70 target was not met and this is reported as-is; see
[SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md).

### Fixed before first release

- **Application would not start from any directory other than its build folder.**
  Two causes: the Python service path was resolved from the process working
  directory instead of the executable's location, and all copies shared one
  WebView2 profile, so a second path could not create a webview
  (`HRESULT 0x800700AA`). The window is now created programmatically with a
  per-installation profile directory.
- **Python interpreter discovery used a wrong path** (`%LOCALAPPDATA%\..\.dsh`)
  and silently fell through to a system Python missing the scientific packages.
  Candidates are now ordered correctly and health-probed before use.
- **Opaque startup errors.** A missing Python package, a non-Python interpreter,
  or a crashed service all produced only "sidecar closed the connection".
  Each case now produces an actionable message.
- **First-run experience**: with no data, the panel showed two empty dropdowns and
  a disabled button. It now explains how to fetch data and offers a Reload action.
- **Frozen playback**: the transport could report "Playing" while the position
  stayed at 0 s, because the frame index only advanced when the next frame was
  already buffered, and prefetching always restarted from the same index.
- **Artifact detection ran after NaN interpolation**, so genuinely non-finite
  samples were never reported.
- **`reject_below` was silently ignored** — Tauri 2 maps JS camelCase argument
  names onto Rust snake_case, so the snake_case key from the frontend was dropped.
- **A Python test depended on pytest's `tmp_path` fixture**, which fails at setup
  when `%TEMP%\pytest-of-<user>` is not writable, reporting an error rather than a
  result. It now uses `tempfile`.

### Fixed after packaging review

Two defects were only visible by running the packaged application on a real
desktop — the existing automated suites were all green while both were present.

- **A stray console window appeared whenever the EEG service started.** The
  release build is a GUI-subsystem binary with no console, so spawning the
  console-subsystem `python.exe` made Windows allocate a new console for it. The
  user saw a black window that stayed open for the whole session and could not be
  dismissed without killing the EEG service. The spawn now sets
  `CREATE_NO_WINDOW` (`0x08000000`). stdin/stdout/stderr pipes are unchanged, so
  diagnostics are unaffected — verified by
  `scripts/verify-stderr-capture.py`.

- **Literal `\`r\`n` escape sequences rendered as visible text** at the bottom of
  the BrainTwin right rail. A PowerShell-generated edit had written the escape
  sequence into JSX as literal characters instead of real newlines, so React
  rendered it as a text node between `<ReplayPanel />` and
  `<ClassificationPanel />`. Restored to real newlines.

- **Packaging note (process, not product):** `frontendDist: "../dist"` means Tauri
  compiles the UI *into the executable*. Replacing the `dist/` folder inside a
  built package has no effect — only `tauri build` produces a new UI. This was
  discovered while validating the fix above and is now documented here so the
  packaging step is not misread later.

### Known limitations

See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). Highlights:

- Balanced accuracy 0.6546 is below the 0.70 target; several subjects are at
  chance. This reflects the dataset, not a pipeline defect.
- A recording is ~123 s, so continuous playback loops by restarting rather than
  seamlessly.
- No bundled Python runtime; a local interpreter is required.
- No installer and no code signing.
- Windows 11 only at this time.
- The 3D overlay is **sensor-space**, not cortical source localisation.

---

## Unreleased

Nothing yet.
