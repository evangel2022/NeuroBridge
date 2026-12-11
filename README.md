# NeuroBridge Studio

**English** · [简体中文](README.zh-CN.md)

**A desktop workstation for exploring real EEG alongside an interactive anatomical
brain — with a per-subject motor-imagery classifier you can inspect, probe, and
reproduce.**

| | |
| --- | --- |
| **Developer** | **Lei Meng** |
| **Email** | **evangel2022@163.com** |
| License | [Apache-2.0](LICENSE) |
| Version | 0.1.0 · Developer Preview |
| Platform | Windows 11 x64 |

[![BrainTwin Studio — recorded EEG driving the 3D brain](docs/demo/02-braintwin-real-eeg.png)](docs/demo/02-braintwin-real-eeg.png)

NeuroBridge Studio replays recorded EEG files, extracts frequency-band features,
classifies motor imagery, and drives a realistic 3D brain model from the measured
scalp data. Everything runs locally. Nothing is sent anywhere.

> **This is a research and demonstration tool, not a medical device.**
> It cannot read thoughts and provides no clinical guidance.
> The 3D overlay is a **sensor-space illustration**, not brain source localisation.
> Read [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md) before drawing any
> conclusion from what you see.

---

## Contents

- [What it does](#what-it-does)
- [Data flow](#data-flow)
- [Getting started](#getting-started)
- [The numbers, stated plainly](#the-numbers-stated-plainly)
- [What this is not](#what-this-is-not)
- [Development](#development)
- [Third-party assets and licences](#third-party-assets-and-licences)
- [Documentation](#documentation)
- [Status](#status)

---

## What it does

### Interactive 3D BrainTwin

A 19-structure anatomical brain (BodyParts3D, CC BY 4.0) rendered with real
shading, orbit/zoom/pan, structure picking, an anatomy tree, hide/isolate, and six
named anatomical views.

![BrainTwin Studio](docs/screenshots/02-braintwin-studio-1920x1080.png)

### Real EEG, not just a demo animation

Load a PhysioNet EDF+ recording and the brain responds to **measured** band power
from that recording's electrodes — δ θ α β γ — updated at 20 Hz.

![Signal Lab](docs/screenshots/03-signal-lab-1920x1080.png)

### A classifier that is honest about uncertainty

CSP + shrinkage LDA, trained per subject. When the decision margin is low the
panel reports **Uncertain — rejected** instead of guessing.

| Accepted prediction | Rejection |
| --- | --- |
| ![](docs/demo/04-panel-classification.png) | ![](docs/demo/08-rejection-state.png) |

### Frequency analysis

Welch PSD with band shading, five integrated band powers, per-channel comparison,
and a live spectrum.

![Frequency Analysis](docs/screenshots/04-frequency-analysis-1920x1080.png)

---

## Data flow

```
   EDF / EDF+ file                          synthetic generator
   (PhysioNet eegmmidb)                     (built-in, deterministic)
          │                                          │
          └──────────────┬───────────────────────────┘
                         ▼
             Python sidecar  (py/nb_eeg/)
             ├── EDF parsing + validation
             ├── notch · zero-phase band-pass · re-reference
             ├── artifact detection
             ├── Welch PSD → five band powers
             └── CSP + shrinkage LDA  → label, margin, rejection
                         │  line-delimited JSON over stdio
                         ▼
             Rust / Tauri bridge  (src-tauri/src/lib.rs)
                         │  async Tauri commands
                         ▼
             React UI  (src/)
             ├── ReplayController  → transport, prefetch, latency
             ├── frameAdapter      → sensor-space → overlay mapping
             └── three.js scene    → brain surface, electrodes, cameras
```

The heavy DSP runs in a **separate Python process**, so the UI never blocks on it.
Measured: 60 FPS rendering with ~11 ms p95 frame round-trip.

---

## Getting started

```bash
# 1. Check your environment
python scripts/doctor.py

# 2. Install Python dependencies (BSD-3-Clause)
python -m pip install -r requirements.txt

# 3. Run the desktop app (prebuilt) or build it
.\neurobridge-studio.exe
# or, from source:
npm install && npm run tauri:build

# 4. Fetch a small real-EEG sample (~10 MB, SHA-256 verified)
python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
```

Then: **BrainTwin Studio → EEG data source → S004 / R03 → Load recording → Play**.

Full instructions: [INSTALL.md](INSTALL.md) · five-minute tour: [QUICKSTART.md](QUICKSTART.md) ·
building from source: [BUILD.md](BUILD.md)

---

## The numbers, stated plainly

| Metric | Value |
| --- | --- |
| Cross-session balanced accuracy | **0.6546** |
| Within-run balanced accuracy | 0.6906 *(weak evidence — correlated trials)* |
| Research target | ≥ 0.70 — **not reached** |
| Subjects / trials | 16 / 600 |
| Individually significant subjects | 3 of 16 |

These come from the PhysioNet EEG Motor Movement/Imagery Dataset (ODC-By 1.0),
left-fist vs right-fist imagery, leave-one-run-out evaluation.

**Why 0.70 was missed:** motor-imagery decodability varies hugely between people.
S004 reaches 0.897; S003 sits at exactly 0.500 (chance). The average is 0.6546.
Nothing was tuned to hide this — see
[SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md) §1.

Reproduce it yourself: [EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md)

---

## What this is not

- ❌ **Not source localisation.** The brain glow shows band power measured at scalp
  electrodes, projected onto the nearest anatomical region. A lit "left parietal
  lobe" does **not** mean that region is active.
- ❌ **Not a medical device.** No diagnosis, no treatment, no clinical use.
- ❌ **Not thought reading.** It decodes two imagined hand movements for one person
  from recorded research data.
- ❌ **Not real-time hardware.** It replays files; no EEG device is read.

---

## Development

```bash
npm test                                         # 38 TypeScript tests
cd py && python -m pytest tests -q               # 48 Python tests
cargo test --manifest-path src-tauri/Cargo.toml  # 10 Rust tests
```

**Stack:** Tauri 2 · React 19 · TypeScript · three.js / React Three Fiber ·
ECharts · Tailwind CSS 4 · Python 3.11+ (scipy, scikit-learn, pyedflib)

```
src/          React UI, 3D scene, EDF parser, replay controller
py/nb_eeg/    DSP, epoching, CSP+LDA, calibration, experiment runner
src-tauri/    Rust shell + Python sidecar bridge
scripts/      doctor, dataset fetch, audits, verification
docs/         model provenance, licence audit, screenshots
```

---

## Third-party assets and licences

| Asset | Licence | Attribution |
| --- | --- | --- |
| **Anatomy model** (BodyParts3D 4.0) | **CC BY 4.0** | © Database Center for Life Science (DBCLS) |
| Model preparation (organui/brain-3d) | MIT | © OrganUI contributors |
| PhysioNet EEGMMIDB (optional data) | ODC-By 1.0 | Schalk, G. (2009) |
| Python deps (numpy, scipy, scikit-learn, pyedflib) | BSD-3-Clause | — |
| Rust / npm deps | MIT / Apache-2.0 / ISC | — |

> **The anatomy model is NOT covered by the Apache-2.0 licence.**
> BodyParts3D, © The Database Center for Life Science licensed under
> [CC Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
> Modifications: 45 source meshes grouped into 19 structures, recentred and scaled,
> axes converted to Y-up, smooth normals recomputed, illustrative colours assigned,
> materials overridden at render time.

Every EEG recording shown comes from the PhysioNet EEG Motor Movement/Imagery
Dataset, distributed under **ODC-By 1.0**. The dataset is **not** redistributed
with this project; if you download it, you carry the attribution obligation:

> Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0).
> PhysioNet. https://doi.org/10.13026/C28G6P

Full notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [NOTICE](NOTICE) ·
Licence audit: [docs/R4-LICENCE-REVIEW.md](docs/R4-LICENCE-REVIEW.md) ·
Model provenance: [docs/reuse/](docs/reuse/)

### Application licence

**Apache License 2.0** — see [LICENSE](LICENSE).

```
Copyright 2026 Lei Meng

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0
```

This covers the NeuroBridge Studio source code and the compiled Windows
application. **It does not cover third-party components** — in particular the
anatomical brain model (CC BY 4.0, DBCLS) is not Apache-2.0 and not copyright
Lei Meng. See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## Documentation

| | |
| --- | --- |
| [简体中文](README.zh-CN.md) | Chinese README |
| [INSTALL](INSTALL.md) | Setup and troubleshooting |
| [QUICKSTART](QUICKSTART.md) | Five-minute tour |
| [BUILD](BUILD.md) | Building from source, running tests |
| [DATASET](DATASET.md) | Data, licence, channel requirements |
| [SCIENTIFIC-LIMITATIONS](SCIENTIFIC-LIMITATIONS.md) | What the numbers mean |
| [EXPERIMENT-REPRODUCIBILITY](EXPERIMENT-REPRODUCIBILITY.md) | Retrain and verify |
| [KNOWN-LIMITATIONS](KNOWN-LIMITATIONS.md) | Current gaps |
| [SECURITY](SECURITY.md) | Data handling, network, reporting |
| [CHANGELOG](CHANGELOG.md) | What changed |
| [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md) | Attribution |

---

## Status

**0.1.0 Developer Preview** — verified on Windows 11: 30-minute wall-clock
stability (0 stalls, 0 errors), 96 automated tests passing, scientific audit
11/11.

Known limitation: a recording is ~123 s, so continuous playback loops by
restarting. See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

---

## Contact

**Developer:** Lei Meng
**Email:** [evangel2022@163.com](mailto:evangel2022@163.com)
**Repository:** <https://github.com/evangel2022/NeuroBridge>
