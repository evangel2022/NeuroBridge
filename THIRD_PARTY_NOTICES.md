# Third-party notices — NeuroBridge Studio

NeuroBridge Studio 0.1.0 Developer Preview
Updated 2026-12-11 for the release candidate.

This file must accompany any redistribution of NeuroBridge Studio or its bundled assets.

---

## 1. Anatomy model — REQUIRED ATTRIBUTION

The anatomical brain mesh in `public/models/brain.glb` is derived from BodyParts3D and is
**not** covered by the application's licence.

> **BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0
> International.**

- Dataset: BodyParts3D 4.0 (released 2013-05-16), IS-A OBJ archive, polygon reduction rate 99 %.
- Source: <https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html>
- Retrieved: 2026-09-25. Model/data licence: **CC BY 4.0**, per the archive licence page
  <https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html> (updated 2025-02-27).
- Original work: Mitsuhashi et al., “BodyParts3D: 3D structure database for anatomical
  concepts”, *Nucleic Acids Research* 37 (2009), D782–D785.
  [doi:10.1093/nar/gkn613](https://doi.org/10.1093/nar/gkn613)
- Runtime asset SHA-256:
  `1e8d62f8579c195a85cf81790cd74b7d1d158e182f418767668089e209f0c478`
  (verify with `npm run verify:model`).

**Modifications (notice required by CC BY 4.0):** OrganUI and this project made the
following changes — 45 source meshes selected and grouped into 19 runtime structures;
compound whole-organ representations and one duplicate aqueduct ownership excluded;
faces triangulated; coordinates recentred and uniformly scaled (×0.02); axes changed from
Z-up to Y-up (`[x, y, z] → [x, z, -y]`); smooth normals recomputed; illustrative colours
assigned; OBJ geometry converted to GLB. NeuroBridge Studio additionally **overrides the
GLB materials at render time** with its own surface shader (colours are illustrative and
do **not** encode function or activity). No further decimation, lobe inference, invented
anatomy, cut surfaces or imaging data were added.

**Full provenance:** `docs/reuse/BRAIN-MODEL-ATTRIBUTION.md`,
`docs/reuse/BRAIN-MODEL-PROVENANCE.md`, `docs/reuse/brain-model-manifest.json`,
`docs/reuse/bodyparts3d-selected-mappings.tsv`,
`docs/reuse/bodyparts3d-license-snapshot.json`,
`docs/reuse/bodyparts3d-archive-license.html.txt`.

**Note on the underlying licence record:** legacy OBJ headers in the BodyParts3D archive
cite CC BY-SA 2.1 Japan, while the current official archive licence grants CC BY 4.0. The
dated licence-page snapshot above is preserved so this discrepancy stays visible. This
distribution relies on the current official archive grant for the directly downloaded assets.

DBCLS does not endorse this application.

---

## 2. Reused open-source project

### organui/brain-3d — MIT

- Repository: <https://github.com/organui/brain-3d>
- Licence text: `docs/reuse/brain-3d-LICENSE-MIT.txt`
  (`MIT License, Copyright (c) 2026 OrganUI contributors`).
- Reused: the prepared `brain.glb` model asset, the 19-structure source→mesh mapping and
  FMA identifiers, and the provenance documentation listed above.
- **No application source code was copied.** The viewer, anatomy tree, picking and
  framing were implemented independently for NeuroBridge (see `docs/REUSE-EVALUATION.md`).

The MIT licence covers OrganUI's original application code only; it does not relicense the
anatomy asset, which remains CC BY 4.0 (section 1).

---

## 3. Projects evaluated and NOT integrated

| Project | Licence | Outcome |
| --- | --- | --- |
| [RLPedro/neuro-signals](https://github.com/RLPedro/neuro-signals) | MIT stated in README, **no LICENSE file**; unprovenanced GLB | No code or asset copied |
| [aces/brainbrowser](https://github.com/aces/brainbrowser) | **AGPL-3.0** | Design research only; not approved for integration into an Apache-2.0 project |

Details and evidence: `docs/REUSE-EVALUATION.md`.

---

## 4. Direct npm dependencies

| Package | Version | Licence |
| --- | --- | --- |
| `react` | 19.3.1 | MIT |
| `react-dom` | 19.3.1 | MIT |
| `three` | 0.187.0 | MIT |
| `@react-three/fiber` | 9.8.2 | MIT |
| `@react-three/drei` | 10.7.9 | MIT |
| `echarts` | 6.1.0 | Apache-2.0 |
| `lucide-react` | 1.89.0 | ISC |
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT |
| `@tauri-apps/cli` (dev) | 2.13.0 | Apache-2.0 OR MIT |
| `vite` (dev) | 8.4.2 | MIT |
| `@vitejs/plugin-react` (dev) | 6.3.1 | MIT |
| `typescript` (dev) | 7.0.2 | Apache-2.0 |
| `vitest` (dev) | 5.1.2 | MIT |
| `tailwindcss` (dev) | 4.3.5 | MIT |
| `@tailwindcss/vite` (dev) | 4.3.5 | MIT |
| `playwright-core` (dev) | 1.65.2 | Apache-2.0 |
| `@types/*` (dev) | — | MIT |

The complete resolved tree (134 packages) with licences is in
`docs/transitive-licenses.json`.

Transitive licence summary: MIT 107, Apache-2.0 11, Apache-2.0 OR MIT 3, BSD-3-Clause 3,
ISC 5, MPL-2.0 2, 0BSD 2.

**Copyleft check:** the only copyleft-licensed packages are `lightningcss` and
`lightningcss-win32-x64-msvc` (**MPL-2.0**). They are a build-time CSS transformer and
native binary used by Tailwind CSS; they are **not linked into or bundled with the
shipped application** and are unmodified. No GPL, AGPL, SSPL, EUPL or CDDL code is present.

---

---

## 5. Python runtime dependencies

The EEG processing service (`py/nb_eeg/`) runs on a local Python interpreter and
imports the following packages. Licence identifiers were read from each
package's own metadata (`importlib.metadata`), not guessed — see
`docs/r4-python-licenses.json` and `scripts/audit-python-licenses.py`.

| Package | Version | Licence | Used for |
| --- | --- | --- | --- |
| `numpy` | 2.3.5 | BSD-3-Clause | array maths for every DSP step |
| `scipy` | 1.18.1 | BSD-3-Clause | Butterworth/notch filters, Welch PSD |
| `scikit-learn` | 1.10.0 | BSD-3-Clause | CSP, LDA, metrics |
| `pyedflib` | 0.1.42 | BSD-3-Clause | reading EDF/EDF+ recordings |
| `joblib` | 1.6.0 | BSD-3-Clause | scikit-learn dependency |
| `threadpoolctl` | 3.8.0 | BSD-3-Clause | scikit-learn dependency |
| `pytest` (dev only) | 9.2.0 | MIT | test suite |

**No copyleft licence is present among the Python runtime dependencies.**

These packages are installed by the user via `python -m pip install -r
requirements.txt`; they are **not** bundled in this release.

---

## 6. Rust crates

The application links about 207 crates. Licence metadata is read from each
crate's `Cargo.toml` in the local registry.

Dominant licences: MIT OR Apache-2.0 (643), MIT (274), Apache-2.0 (86),
Unicode-3.0 (66), plus BSD-3-Clause, Zlib and Unlicense variants. All are
permissive.

### MPL-2.0 crates — verified as build-time only

Nine crates in the wider registry carry MPL-2.0. Five of them appear in
`cargo tree -e normal`: `cssparser`, `cssparser-macros`, `selectors`,
`dtoa-short`, `option-ext` (via `dom_query`).

Every dependency path to them passes through **`tauri-build`
[build-dependencies]** or **`tauri-macros` (proc-macro)** — code that executes
only during compilation and is not linked into the shipped program.

This was verified two independent ways (`scripts/audit-mpl-linkage.ps1`,
`docs/r4-mpl-linkage.json`):

1. **Dependency-path analysis** — every route to `dom_query` crosses a
   build-dependency or proc-macro edge.
2. **Binary string scan** — the shipped 8.98 MB binary contains none of the
   distinctive identifiers for those five crates, while positive controls
   (`tauri`, `serde`) are present, showing the scan works.

Therefore MPL-2.0 imposes no obligation on the distributed program. No GPL,
AGPL, SSPL, EUPL or CDDL crate is linked.

> Note: `cargo tree -e normal` follows proc-macro edges, which is why these
> crates appear in the "normal" tree. That is a presentation artefact of Cargo,
> not evidence of linkage.

---

## 7. EEG dataset (optional, not bundled)

The sample data is the **PhysioNet EEG Motor Movement/Imagery Dataset 1.0.0**
under the **Open Data Commons Attribution License v1.0 (ODC-By 1.0)**.

If you download or redistribute it, keep this attribution:

> Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0).
> PhysioNet. RRID:SCR_007345. https://doi.org/10.13026/C28G6P

**No EEG recordings are included in the NeuroBridge Studio release package.**
Developers download them themselves with `scripts/fetch_eegmmidb.py`; the
attribution obligation then sits with them, and is documented in
[DATASET.md](DATASET.md) §8.

---

## 8. Fonts and icons

No web font files are bundled. The UI uses the operating system UI stack
(`Segoe UI Variable Text`, `Segoe UI`, `system-ui`) and a monospace stack
(`Cascadia Mono`, `Consolas`, `ui-monospace`), so no font licence is redistributed.

Icons are from Lucide (`lucide-react`, ISC licence) and are rendered as SVG paths at
runtime. The application icon (`src-tauri/icons/*`) is original artwork generated by
`scripts/make-icons.cjs` with no third-party imagery.

---

## 9. Application licence

**Apache License 2.0.** Copyright 2026 Lei Meng. The full licence text is in
[`LICENSE`](LICENSE); the attribution notice is in [`NOTICE`](NOTICE).

This licence applies to the NeuroBridge Studio source code and the compiled
Windows application only. It does **not** apply to any component listed in
sections 1–8 above.

### It does not apply to

| Component | Actual licence | Rights holder |
| --- | --- | --- |
| Anatomy model (`public/models/brain.glb`) | **CC BY 4.0** | Database Center for Life Science (DBCLS) |
| organui/brain-3d preparation | MIT | OrganUI contributors |
| Rust crates | MIT / Apache-2.0 / BSD / Unicode-3.0 | respective authors |
| npm packages | MIT / Apache-2.0 / ISC | respective authors |
| Python packages | BSD-3-Clause / MIT | respective authors |
| PhysioNet EEGMMIDB | ODC-By 1.0 | PhysioNet / G. Schalk |

**Nothing in these notices is relicensed by the NeuroBridge license.** In
particular, the Apache-2.0 grant does not extend to the BodyParts3D anatomy
model, which remains CC BY 4.0 and requires the attribution in section 1 to be
preserved.

### Full compliance review

Background, dependency-tree analysis and the MPL-2.0 build-time determination:
[`docs/R4-LICENCE-REVIEW.md`](docs/R4-LICENCE-REVIEW.md).

