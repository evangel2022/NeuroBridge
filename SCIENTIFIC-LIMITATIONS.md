# SCIENTIFIC LIMITATIONS — read this before trusting any number

NeuroBridge Studio is a **research and demonstration tool**. This document states
plainly what it does, what it does not do, and where the displayed numbers come
from. Every claim here is traceable to a file in this repository.

---

## 1. The headline numbers

| Metric | Value | What it means |
| --- | --- | --- |
| **Cross-session balanced accuracy** | **0.6546** | Train on some recording runs, test on a *different* run of the same person. This is the primary, honest generalisation figure. |
| Within-run balanced accuracy | 0.6906 | Train and test on different parts of the *same* run. **Weak evidence** — adjacent trials are correlated in time, so this flatters the classifier. |
| Research target | ≥ 0.70 | **Not reached.** |
| Subjects evaluated | 16 | Of 17 downloaded; S017 has only one run and cannot be split. |
| Trials | 600 | Balanced 296 / 304. |
| Individually significant subjects | 3 of 16 | S004 (p = 0.0025), S007 (p = 0.0015), S010 (p = 0.0195) by permutation test. |

Source: `docs/nb002-baseline-17subjects.json`.

### Why the target was missed

Motor-imagery decodability varies enormously between people — a well-documented
phenomenon in the BCI literature (sometimes called "BCI illiteracy"). In this
dataset:

- **S004** decodes well: 0.897 balanced accuracy.
- **S003** sits at exactly chance: 0.500.

Averaging over 16 subjects lands at 0.6546. This is a property of the data and
the task, not a bug in the pipeline: the same pipeline that gets 0.897 on S004
gets 0.500 on S003.

**We did not tune the threshold, select favourable subjects, or re-split data to
reach 0.70.** A release candidate that reported 0.70 would be reporting a
different, dishonest experiment.

---

## 2. Sensor-space visualisation is NOT source localisation

This is the single most important distinction in the software.

### What the 3D overlay actually shows

EEG electrodes sit on the **scalp**. Each electrode measures a mixture of activity
from large regions of cortex beneath it, smeared by the tissue in between.

The overlay works like this:

1. For each electrode, measure the power in each frequency band (δ θ α β γ).
2. Colour the anatomical structure nearest that electrode according to how much
   of that band's power is present.

**Therefore: a lit "left parietal lobe" does NOT mean the left parietal lobe is
active.**

It means the electrodes mapped to that region recorded relatively more power in
the selected band. That is a statement about the scalp signal, not about the
brain inside.

### What would be needed for real source localisation

- A forward model (how a cortical dipole projects to each electrode, given head
  geometry and conductivity)
- A realistic head model (individual MRI or a template BEM/FEM)
- An inverse solution (e.g. minimum-norm, beamforming, sLORETA)
- Validation against simultaneous intracranial or fMRI data

**None of these are implemented.** The electrode-to-structure mapping in
`src/core/eeg/frameAdapter.ts` is a hand-written lookup table that projects each
scalp electrode onto the nearest available 3D marker **of the same hemisphere**.
It is an illustration aid, nothing more.

### How the software says this

- The 3D stage carries a permanent banner: *"Illustrative sensor-space overlay —
  not source localisation"*.
- The processing service returns a `mappingNote` stating the same.
- The overlay panel is labelled *"Activity overlay · illustrative"*.

If you see a screenshot of this tool described as "showing brain activity in
region X", it is a misreading. Please do not use such descriptions.

---

## 3. The classifier

**Pipeline:** Common Spatial Patterns (CSP) → shrinkage LDA on log-variance
features, 8–30 Hz, per subject.

| Aspect | Detail |
| --- | --- |
| Task | Left-fist vs right-fist **motor imagery** |
| Training | Per subject, on that subject's own runs only |
| Evaluation | Leave-one-run-out (cross-session) |
| Feature window | 0.5–3.5 s after the cue |
| Channels | 15 sensorimotor electrodes (C3/C4/Cz and neighbours) |

### What it can and cannot do

**Can:** distinguish two imagined hand movements for one specific person, given
their own calibration data, from recorded research data, at roughly 65 % balanced
accuracy on average.

**Cannot:**

- Read a person's thoughts, intentions, or mental content of any kind
- Transfer to a new person without recalibration
- Transfer to a different task, montage or hardware
- Decode anything it was not trained on
- Operate on live brain activity (it processes recorded files)

### Rejection

When the decision-function margin is below the threshold, the panel reports
**Uncertain — rejected** rather than showing a label. This is deliberate: a
low-confidence BCI guess must never be presented as a definite intention.

**Measured honestly:** raising the rejection threshold reduces the number of
answers but **does not reliably raise accuracy** (pooled balanced accuracy
0.652 → 0.657 as rejection rises to 32.6 %). Rejection is a safety behaviour, not
a performance trick.

---

## 4. Not a medical device

This software is **not** a medical device and has not been reviewed or cleared by
any regulator.

- It provides no diagnosis, treatment, or clinical guidance.
- It must not be used to make decisions about a person's health.
- It must not be used for neurofeedback therapy, seizure detection, or any
  clinical interpretation.
- The data it displays comes from healthy volunteer research recordings and from
  a generator, never from a patient.

---

## 5. Data provenance

Everything shown comes from one of two places, and the UI always says which:

| Source | Where it comes from |
| --- | --- |
| **Synthetic** | A deterministic generator inside the app. Not a person. |
| **Recorded** | PhysioNet EEGMMIDB, ODC-By 1.0 — 109 healthy volunteers, motor imagery. |

The footer, the data-source panel, and every classification result carry a
provenance label. There is no mode where real and simulated data are
indistinguishable.

### The synthetic generator

The built-in generator produces EEG-shaped signals (five narrowband rhythms, one
per band, plus seeded white/pink noise and a slow baseline wander — implemented in
`src/core/sim/synthesizer.ts`). It is **not a physiological model**: it does not
simulate cortical dynamics, volume conduction, eye blinks or electrode impedance,
and no scientific conclusion may be drawn from it.

It is, however, fully deterministic: the same seed and parameters always produce
the same waveform, which is what makes the NB-UI-001 screenshots reproducible.

---

## 6. What the algorithm does NOT do

To prevent over-reading, here is an explicit list:

- No source localisation, forward modelling, or inverse solution
- No connectivity, coherence, or phase analysis
- No P300 or SSVEP decoding (the interface is extensible; only motor imagery is
  trained and exposed)
- No cross-subject transfer learning
- No deep learning
- No real-time hardware acquisition (files are replayed, no device is read)
- No error-related potentials, no artifact-free guarantee, no clinical scoring

---

## 7. Reproducibility

Every number in §1 can be regenerated on your machine:

```bash
python scripts/fetch_eegmmidb.py --subjects 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16 \
                                 --runs R03,R07,R11
cd py && python -m nb_eeg.experiment --output ../docs/rerun.json
```

See [EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md) for the exact
procedure and expected ranges.

**Nothing in this repository has been tuned to produce a nice-looking result.**

---

## 8. Audit trail

| Claim | Evidence file |
| --- | --- |
| 0.6546 cross-session, 0.6906 within-run, 16 subjects | `docs/nb002-baseline-17subjects.json` |
| No data leakage (CSP/scaler fitted on train only) | `docs/nb002e-scientific-audit.json` (11/11 checks) |
| 30-minute stability, 0 stalls, 0 errors | `docs/nb002e-stability-wallclock.json` |
| Performance and latency measurements | `docs/nb002e-performance-audit.json` |
| Final acceptance verdict | `docs/NB-002-E-FINAL-ACCEPTANCE.md` |

The scientific audit is adversarial: it attempts to break the result rather than
confirm it, including checking that the test set never influenced the model, the
scaler, or the rejection threshold.

---

## 9. Summary

> NeuroBridge Studio visualises recorded human EEG and a per-subject motor-imagery
> classifier on a 3D brain. It reaches 0.6546 cross-session balanced accuracy on
> 16 subjects from one public dataset — below its 0.70 target.
>
> The 3D overlay is a **sensor-space illustration**, not brain source
> localisation.
>
> It is not a medical device, cannot read thoughts, and must not be used for
> clinical or real-world actions.
