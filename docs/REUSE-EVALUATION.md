# Open-source reuse evaluation — NB-UI-001

Date: 2026-12-10
Evaluator: NeuroBridge (DeepSeek Harness session `lead`)

This document records the licence, quality, dependency and provenance assessment of the
three reference projects named in the milestone brief, and what (if anything) was reused.

Summary matrix
--------------

| Project | Licence (verified) | Decision | What was reused |
| --- | --- | --- | --- |
| [organui/brain-3d](https://github.com/organui/brain-3d) | MIT (app code) + CC BY 4.0 (model) | **Adopt**: model asset + technique | `brain.glb`, structure→mesh mapping, FMA identifiers, provenance docs; code*techniques* re-implemented |
| [RLPedro/neuro-signals](https://github.com/RLPedro/neuro-signals) | MIT (stated in README; **no LICENSE file in repo**) | **Reject code, keep concept** | Concept only: 2D waveform + 3D sync. No code copied |
| [aces/brainbrowser](https://github.com/aces/brainbrowser) | **AGPL-3.0** (GitHub API `license.spdx_id`) | **Research only — no integration** | Design research only |

---

## A. organui/brain-3d — ADOPTED

**Verification performed**

- Cloned the repository and read `LICENSE` (MIT © 2026 OrganUI contributors),
  `README.md`, `docs/MODEL_PROVENANCE.md`, `public/models/ATTRIBUTION.md` and
  `public/models/manifest.json`.
- Recomputed the SHA-256 of `public/models/brain.glb` and compared it with the
  manifest's pinned `runtime.sha256`:

  ```
  actual  : 1e8d62f8579c195a85cf81790cd74b7d1d158e182f418767668089e209f0c478
  expected: 1e8d62f8579c195a85cf81790cd74b7d1d158e182f418767668089e209f0c478
  result  : match
  ```

- Inspected the GLB container directly: glTF 2.0, 19 nodes / 19 meshes / 19 materials,
  **no images, no textures, no extensions**, 232,420 triangles, POSITION+NORMAL only.
  This confirmed the asset is self-contained and carries no untracked textures.
- Read the source to judge quality: `src/framing.ts` (surface-sample framing),
  `src/SceneCanvas.tsx` (manual `createRoot` so async renderer failures reach a DOM
  fallback), `src/picking.ts` (prefer solid over ghosted geometry), `src/anatomy.ts`
  (structure metadata) and `docs/VERIFICATION.md`. The code is carefully written.

**Licence assessment**

The repository separates two licences explicitly and correctly:

- Application code: **MIT**. Compatible with the project's Apache-2.0 target.
- Anatomy model: **BodyParts3D 4.0**, © The Database Center for Life Science (DBCLS),
  licensed under **CC BY 4.0** via the official archive licence (updated 2025-02-27),
  retrieved 2026-09-25. CC BY 4.0 is attribution-only and compatible with redistribution.

The repository also honestly discloses that legacy OBJ headers cite CC BY-SA 2.1 Japan
while the current archive licence grants CC BY 4.0, and preserves a dated licence-page
snapshot. That snapshot is copied into `docs/reuse/` here so the discrepancy stays visible.

**What was reused**

1. **The prepared model** `public/models/brain.glb` → `public/models/brain.glb`, byte
   identical (verified by `npm run verify:model`).
2. **Structure identifiers and FMA codes** (FMA72970, FMA67944, …) and the
   19-structure grouping, so the anatomy tree, region list and future features share a
   stable vocabulary with the upstream project.
3. **Provenance documentation**: `docs/reuse/BRAIN-MODEL-ATTRIBUTION.md`,
   `brain-model-manifest.json`, `BRAIN-MODEL-PROVENANCE.md`,
   `bodyparts3d-selected-mappings.tsv`, `bodyparts3d-license-snapshot.json`,
   `bodyparts3d-archive-license.html.txt`, `brain-3d-LICENSE-MIT.txt`.

**What was deliberately *not* copied**

- No application source was copied. The viewer was rebuilt for this product's needs
  (see below), because the upstream viewer is bound to Base UI, a shadcn anatomy-tree
  component, `bun` scripts, Tailwind v4 + Vite 8 and its own state model, none of which
  fit the NeuroBridge shell or the required sensor-overlay features.
- The upstream GLB material *colours* were replaced by a custom shader; the GLB itself
  still carries its original materials, which NeuroBridge overrides at render time.

**Concepts and techniques re-implemented in-house (MIT-compatible, already unencumbered):**

- Surface-sampling camera framing to fill the stage consistently.
- Manual `createRoot` renderer ownership so a WebGL failure falls back to DOM instead
  of an unhandled rejection.

---

## B. RLPedro/neuro-signals — REJECTED FOR CODE REUSE

**Verification performed**

- The full repository tree was retrieved via the GitHub API: **11,455 blobs, of which
  11,421 (99.7 %) are committed `node_modules`**. The Git default-branch metadata reports
  **no licence** (`license` is null).
- The README states `MIT © Ricardo Pedro`, but **no LICENSE file exists anywhere in the
  repository** (verified by searching the tree for `LICEN[CS]E` outside `node_modules`).
  A README sentence is weak provenance for a legal deposition, especially in a repository
  that also commits hundreds of third-party packages under their own licences.
- Source quality review of the files that matter:
  - `client/src/components/charts/LiveSignalCanvas.tsx`: the render loop calls
    `resizeAndClear()` **every animation frame** (resetting the canvas backing store at
    60 fps), then redraws all channels; contains a debug HUD (`visible: … rect: …`,
    `lastAppendΔ`) shipped to users; uses an ad-hoc module-level `persistentHistories` tied
    to a hard-coded `SESSION_ID = "demo-session"`; the canvas is cleared and re-sized on
    every frame rather than only on resize. This is precisely the anti-pattern the
    milestone brief tells us to avoid for persistent rendering buffers.
  - `client/src/context/NeuroStreamContext.tsx` + `useWebSocketStream.ts`: the data path
    requires a separate Node/Express WebSocket server. The brief requires a zero-backend,
    local, offline desktop app, so the architecture is incompatible.
  - `client/src/components/three/BrainScene.tsx`: clones `gltf.scene` **inside render**
    (`gltf.scene.clone(true)` runs on every React render), mutates materials during render
    (a side effect in the render phase), scales the whole brain as a "pulse"
    (`finalScale … 1.45`), and enables `autoRotate` by default. All of these conflict with
    the "avoid unnecessary re-rendering of the 3D scene" requirement, and the scale-pulsing
    is a game-like effect the brief explicitly discourages.
  - `server/src/neuroStream.ts`: the "EEG" is `sin(2π·f·t)` at 10 ms spacing plus uniform
    noise and random spikes — not deterministic (uses `Math.random()`), not seeded, not
    250 Hz, not eight channels, and has no frequency-band structure at all.
- Model asset: `client/public/models/brain.glb` (1.4 MB) has **no provenance statement**
  and no licence notice. The brief forbids embedding assets with unclear redistribution
  rights.

**Decision:** do not copy any code or asset. The cost of adopting it (a WebSocket backend,
a licence file that does not exist, per-frame full-canvas redraws, render-phase side
effects, and an unprovenanced model) exceeds the cost of implementing the required
behaviour directly — which is what NeuroBridge does, with a deterministic seeded
synthesiser, persistent ring buffers and an imperatively updated scene.

**Concept kept:** a single montage view that pairs a 2D waveform with a 3D anatomical view
and shared channel focus. That interaction idea is not copyrightable and is implemented
independently.

---

## C. aces/brainbrowser — RESEARCH ONLY, NO INTEGRATION

**Verification performed**

- GitHub API metadata: `license.spdx_id = "AGPL-3.0"`, 403 stars, active
  (last push 2026-11-03).
- The tree shows an ES5/Grunt/jQuery-era codebase (`Gruntfile.js`, `jquery-ui` themes,
  vendored `three.js` at `src/brainbrowser/surface-viewer/lib/three.js`, 888 KB),
  readers for FreeSurfer/MINC/NIfTI/MNI-OBJ and a custom volume/overlay pipeline.

**Decision:** **AGPL-3.0 is not approved for code integration** into the planned
Apache-2.0 NeuroBridge project, exactly as the brief states. No file, snippet, colour map,
shader or data format reader was copied. The project is not referenced at runtime.

**Design research taken (concepts only, no code):**

- Conventional separation of a *surface viewer* (anatomical mesh + camera) from a
  *volume viewer* (slices), and the idea of a viewer "tree store" that mirrors the scene
  graph in a list — mirrored conceptually by the anatomy tree / 3D selection synchronisation.
- Colour-map and intensity-overlay conventions for neurological surfaces (mapping a scalar
  to a restrained ramp rather than a rainbow), which informed the decision to use a single
  band-identity accent colour on the brain rather than a multi-hue activity map.

---

## Net licence position of NeuroBridge Studio

- Application source: Apache-2.0 (declared in `package.json`; licence text to be added at
  release).
- Bundled model `public/models/brain.glb`: **CC BY 4.0**, © DBCLS, prepared by OrganUI
  (MIT). Attribution is displayed in-app (Settings → About & attribution, BrainTwin footer
  notice) and in `THIRD_PARTY_NOTICES.md`, with the full provenance chain in `docs/reuse/`.
- Direct npm dependencies are all permissive and are inventoried in
  `THIRD_PARTY_NOTICES.md`. **No AGPL, GPL or SSPL code is linked or bundled.**
