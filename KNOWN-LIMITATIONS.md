# KNOWN LIMITATIONS — NeuroBridge Studio 0.1.0

An honest inventory of what is missing, imperfect, or deliberately out of scope in
this release. Nothing here is a hidden defect; if it mattered to a developer, it is
on this list.

For scientific caveats see [SCIENTIFIC-LIMITATIONS.md](../SCIENTIFIC-LIMITATIONS.md).

---

## 1. Scientific

### 1.1 The 0.70 accuracy target was not met
Cross-session balanced accuracy is **0.6546** over 16 subjects, against a research
target of ≥ 0.70.

Only 3 of 16 subjects are individually significant. Several sit near chance,
including S003 at exactly 0.500. This reflects well-documented between-subject
variability in motor-imagery decodability, not a pipeline defect — the same
pipeline scores 0.897 on S004 and 0.500 on S003.

No subject selection, threshold tuning, or re-splitting was applied to reach the
target. See [SCIENTIFIC-LIMITATIONS.md](../SCIENTIFIC-LIMITATIONS.md) §1.

### 1.2 Rejection does not reliably improve accuracy
The classifier can abstain when the decision margin is low. Measured effect:
pooled balanced accuracy 0.652 → 0.657 as the rejection rate rises to 32.6 %.

Abstention is a **safety behaviour** (a low-confidence BCI must not assert an
intent), not an accuracy technique. Presented as such in the UI and docs.

### 1.3 Only one task is exposed
Only left-fist vs right-fist motor imagery (runs R03/R07/R11). The both-fists vs
both-feet runs (R04/R08/R12) exist in the data path but are **not exposed in the
UI**, to keep the demonstrated task unambiguous.

### 1.4 Per-subject models only
No cross-subject transfer. A new person requires their own calibration runs. The
shipped pipeline will not classify a subject it has no model for; the UI says so
rather than guessing.

### 1.5 16 subjects, one dataset
All results come from PhysioNet EEGMMIDB. Nothing has been validated on other
datasets, other hardware, or other populations.

---

## 2. Visualisation

### 2.1 The 3D overlay is sensor space, not source localisation
Band power measured at scalp electrodes is projected onto the nearest anatomical
region **of the same hemisphere** using a hand-written lookup table
(`src/core/eeg/frameAdapter.ts`).

A lit "left parietal lobe" means the electrodes mapped to that region recorded
relatively more power in the selected band. It does **not** mean that structure is
active.

No forward model, inverse solution, or head model is implemented. The stage
carries a permanent "not source localisation" banner.

### 2.2 Midline electrodes do not light any marker
Cz, CPz and FCz have no lateralised 3D marker. They contribute only to the
averaged band emphasis. Documented rather than silently approximated.

### 2.3 Right parietal markers are approximated
The brain has no right-parietal 3D marker, so `CP4` and `P4` both map to `C4`.
This is an explicit compromise, recorded in `frameAdapter.ts`.

### 2.4 The overlay animates at 20 Hz, not the render rate
Band power is a 2-second window estimate. Refreshing it at 60 Hz would add noise,
not information. Rendering stays at ~60 FPS; the data updates at 20 Hz.

### 2.5 WebGL 2 required for the 3D stage
Without hardware acceleration the stage shows an explicit notice instead of
rendering. All other pages still work.

---

## 3. Playback

### 3.1 Recordings loop by restarting, not seamlessly
A single eegmmidb recording is **~123 seconds**. Continuous playback therefore
requires roughly 15 loops in 30 minutes.

**Current behaviour:** at the end of the recording the transport enters `Ended`
and stops. You press **Play** (or **Rewind** then **Play**) to loop.

Verified over a real 30-minute wall-clock run: every loop resumed correctly, 0
stalls, 0 errors (`docs/nb002e-stability-wallclock.json`).

**Why not fixed in this release:** automatic looping is a small change, but the
replay transport had just been through acceptance and the authorisation
explicitly forbade large refactors without prior approval. Recorded as a known
limitation rather than quietly changed. Proposed fix for a future release is in
§7.

### 3.2 No live device input
The app replays files. No BrainFlow / hardware adapter is implemented, and no EEG
device is read. The architecture reserves a `device` source kind but it is not
wired up.

### 3.3 Playback position is shown to one decimal place
The transport readout rounds to 0.1 s. At 20 Hz the underlying data updates faster
than the text changes. (This once caused a performance measurement to be misread
as a 10 Hz update rate; measured at the source, it is 19.87 Hz.)

---

## 4. Environment and packaging

### 4.1 Requires a local Python interpreter
The EEG service is a Python process. It needs `numpy`, `scipy`, `scikit-learn`
and `pyedflib`.

Resolution order: `NEUROBRIDGE_PYTHON` → `runtime\python\` next to the app → the
DSH-managed runtime → `python` / `py` on PATH. Each candidate is health-checked
before use, so an interpreter lacking the packages is skipped rather than silently
selected.

**No bundled interpreter is included in this release.** A self-contained build
(PyInstaller or similar) is future work; it is a meaningful size increase and
needs its own verification pass.

### 4.2 Windows 11 only
The desktop shell is built and verified on Windows 11 (build 22000+). macOS and
Linux are untested. The browser preview runs anywhere but cannot replay recorded
data.

### 4.3 WebView2 required
Standard for Tauri apps on Windows 11, but worth knowing: `scripts/doctor.py`
checks for it.

### 4.4 No installer
The release candidate is a portable directory plus an `.exe`. There is no MSI/NSIS
installer, no automatic update mechanism, and no code signing.

Unsigned binaries trigger SmartScreen warnings on a fresh machine.

---

## 5. Distribution and licensing

### 5.1 The application licence is not declared
`package.json` names Apache-2.0 but **no `LICENSE` file exists**. The final
choice belongs to the project owner.

Without a licence file, a public source release defaults to "all rights reserved",
which contradicts the purpose of a Developer Preview. This is the primary
reservation on the release verdict. See
[docs/R4-LICENCE-REVIEW.md](R4-LICENCE-REVIEW.md) §7.

### 5.2 No EEG data or trained models are shipped
Both are produced by the developer following
[DATASET.md](../DATASET.md) and
[EXPERIMENT-REPRODUCIBILITY.md](../EXPERIMENT-REPRODUCIBILITY.md). This keeps the
package small and the dataset attribution with the developer, but means a fresh
clone shows only the synthetic generator until those steps are run.

### 5.3 The dataset must not be mixed
Using executed-movement runs (R05/R06/R09/R10/R13/R14) in place of imagery runs
would invalidate the experiment. The fetch script defaults to the correct runs.

---

## 6. Testing

### 6.1 The replay regression tests do not reproduce the original freeze
A real defect was fixed in NB-002-E: under buffer starvation the transport
reported "Playing" while frozen at 0 s.

**The 7 regression tests added for it pass on the buggy code too** — the mocked
bridge is too fast to drain the buffer, so the failing path is never exercised.
The fix was validated by reproducing the fault in the real application instead.
The tests prevent coarse regressions only; they are not proof of the fix.

Stated here because a green test suite that does not cover the bug it was written
for is worth knowing about.

### 6.2 No automated UI test in the release pipeline
The end-to-end scripts (`scripts/e3-*`, `scripts/e1-*`) drive the real app over
CDP, but they are not wired into CI. They require a running desktop app and a
debugging port, and were run manually for this release.

### 6.3 One unreproduced app exit
During NB-002-E, one intermediate 30-minute run ended with the application
exiting after ~20 minutes. No crash dump or WER report exists, so the cause could
not be determined.

Mitigating evidence: that run used a pre-fix binary, and two subsequent runs
(including the final 30-minute acceptance run) completed cleanly with zero memory
or handle growth. Treated as intermittent and unreproduced, not resolved.

---

## 7. Proposed work for a future release

Not done in 0.1.0; listed so the trade-offs are explicit.

| Item | Effort | Notes |
| --- | --- | --- |
| Seamless playback looping | small | Wrap instead of entering `Ended`; needs a regression test that fails without it |
| Bundled Python runtime | medium | Removes the biggest install hurdle; requires size and licence review |
| Installer + code signing | medium | Needs a certificate and a signing policy |
| Cross-subject transfer | research | Would need a properly held-out subject pool |
| More BCI tasks (P300, SSVEP) | research | Interface is extensible; each needs its own data and validation |
| Hardware input (BrainFlow) | medium | The `device` source kind is reserved but unimplemented |
| CI wiring for the CDP test scripts | small | Requires a Windows runner with WebView2 |

---

## 8. Summary

| Area | State |
| --- | --- |
| Core experience (install → replay → BrainTwin → classify) | **Works, verified** |
| Scientific honesty | **Strong** — numbers reported as-is, audit passing |
| Licence compliance for third-party assets | **Compliant** |
| Application licence | **Not declared — blocks a public source release** |
| Playback looping | Works, but restarts rather than looping seamlessly |
| Packaging | Portable build only; no installer, no bundled Python |

