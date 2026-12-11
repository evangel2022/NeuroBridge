# EXPERIMENT REPRODUCIBILITY

How to regenerate every number NeuroBridge Studio reports, on your own machine,
and check that you get the same answers.

---

## 1. What you can reproduce

| Artifact | Command | Expected result |
| --- | --- | --- |
| Per-subject models | `python -m nb_eeg.experiment` | 16 `.npz` models in `data/models/` |
| Cross-session BA | same | **0.6546** (16 subjects, 600 trials) |
| Within-run BA | same | **0.6906** *(weak evidence)* |
| Full report | same | `docs/nb002-baseline-17subjects.json` |
| Scientific audit | `python py/e2_scientific_audit.py` | 11/11 checks pass |
| Unit + integration tests | `pytest py/tests` | 48 passed |
| TypeScript tests | `npm test` | 33 passed |

Runs are deterministic: the pipeline has a fixed random seed for the permutation
test and no other stochastic step, so re-running should reproduce the published
numbers, not merely land "in the same ballpark".

---

## 2. Prerequisites

```bash
python -m pip install -r requirements.txt
python -m pip install pytest          # only for the test suites
python scripts/doctor.py              # confirm everything is present
```

You need the dataset. The published experiment used **16 subjects × 3 imagery
runs** (R03, R07, R11):

```bash
python scripts/fetch_eegmmidb.py --subjects 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16 \
                                 --runs R03,R07,R11
```

That is 48 files, roughly 120 MB. Every file is SHA-256 verified against the
publisher's list before being written.

> **Do not use R04/R08/R12 for this experiment.** Those runs are a different task
> (both fists vs both feet). Mixing them in changes the experiment.

---

## 3. Regenerate the models and the headline numbers

```bash
cd py
python -m nb_eeg.experiment --output ../docs/rerun.json
```

Output looks like:

```
files        : 48
subjects     : 16
epochs       : 600  {'left_fist': 296, 'right_fist': 304}
cross-session BA : 0.655
within-run  BA   : 0.691
rejection rate   : 0.112
report       : ../docs/rerun.json
```

### Compare against the published baseline

```bash
python -c "
import json
base = json.load(open('../docs/nb002-baseline-17subjects.json'))
rerun = json.load(open('../docs/rerun.json'))
for key in ('crossSessionRunHoldout', 'withinRunTemporalSplit'):
    a = base['results'][key]['meanBalancedAccuracy']
    b = rerun['results'][key]['meanBalancedAccuracy']
    print(f'{key:28} baseline={a:.4f} rerun={b:.4f} delta={abs(a-b):.4f}')
"
```

Expected: deltas of about 0.000–0.002. Small differences can come from
floating-point library versions; anything larger means something changed.

### What each number means

- **crossSessionRunHoldout** — train on a subject's other runs, test on one held-out
  run (leave-one-run-out, pooled). This is the primary figure: **0.6546**.
- **withinRunTemporalSplit** — train on the first 70 % of each run, test on the
  last 30 %. **Weak evidence**: adjacent trials correlate in time, so this is
  optimistic. Reported for completeness, never as the headline.

The release candidate deliberately does not ship trained models, so that you
produce them yourself from the data rather than trusting a binary blob.

---

## 4. Verify the science held up

```bash
python py/e2_scientific_audit.py
```

This is an adversarial audit, not a rubber stamp. It checks, among other things:

1. Dataset provenance — every file's SHA-256 against the publisher's list
2. Train/test separation — no trial appears in both
3. **CSP leakage** — spatial filters fitted on training data only
4. **Scaler leakage** — standardisation statistics from training data only
5. Cross-session independence — the held-out run never enters training
6. Threshold selection — not tuned on test data
7. Reproducibility — stored models re-classify consistently
8. Per-subject results present for all subjects
9. Statistical framing — the two accuracy figures are not conflated

Expected: **11/11 PASS**.

Sample output:

```
[PASS] 3. CSP fitted on training data only
       CSP.transform(X) takes no labels and is deterministic; filters are stored
       at fit time from X_train,y_train and only applied afterwards
[PASS] 4. StandardScaler fitted on training features only
       scaler mean matches mean of TRAIN features (max diff 0.00e+00)
```

---

## 5. Run the test suites

```bash
# Python: DSP, epoching, classifier, leakage guards, replay integration
cd py && python -m pytest tests -q

# TypeScript: EDF parser (cross-checked against pyedflib), simulation, transport
npm test

# Rust: sidecar bridge and error diagnosis
cargo test --manifest-path src-tauri/Cargo.toml
```

Expected: **48 + 33 + 9 = 90 tests passing.**

### The EDF parser is cross-checked

`src/core/eeg/edf.test.ts` asserts the in-house parser against values captured
independently with pyedflib — channel count (65 signals = 64 EEG + 1 annotation),
160 Hz, 20,000 samples, first channel values `[-57, -49, -55, -73, -87]`, and
**30 annotations** with the exact onsets `0.000 / 4.200 / 8.300 / 12.500`.

If you change the parser, this test tells you immediately whether it still agrees
with a second implementation.

---

## 6. Reproduce the performance claims

```bash
# 30-minute wall-clock stability with the real desktop app
node scripts/e1-stability-wallclock.cjs <cdp-port> 30

# Latency, render rate, memory
node scripts/e4-performance-audit.cjs <cdp-port>

# EEG update rate (measured at the source, not from rounded UI text)
node scripts/e4b-update-rate.cjs <cdp-port>
```

Launch the app with a debugging port first:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9390"
.\neurobridge-studio.exe
```

Expected (from the released verification):

| Metric | Expected |
| --- | --- |
| Render rate | ~60 FPS |
| EEG update rate | ~20 Hz |
| In-app frame round trip, p95 | ~11 ms |
| 30-minute memory growth | under 5 MB |

Full results: `docs/nb002e-stability-wallclock.json`,
`docs/nb002e-performance-audit.json`.

---

## 7. Configuration used for the published results

For exact reproduction, these are the settings behind every reported number.

**Preprocessing** (`PreprocessConfig`):

```
line_freqs       = [50.0] Hz, Q = 30
bandpass         = 0.5 – 45.0 Hz, Butterworth order 4, zero-phase
reference        = "average"
amplitude_threshold = 500 µV   (artifact rejection)
```

**Epoching** (`EpochConfig`):

```
tmin = 0.5 s, tmax = 3.5 s      (relative to the cue)
max_artifact_fraction = 0.1
```

**Classifier**: CSP (4 components per class), 8–30 Hz, shrinkage LDA,
`reject_below = 1.0` decision-margin units.

**Data**: eegmmidb R03/R07/R11 only, left-fist (T2) vs right-fist (T1).

> The artifact threshold of 500 µV was chosen by measuring the amplitude
> distribution of the actual recordings (p99.9 ≈ 310 µV, max ≈ 540 µV). A
> threshold of 150 µV — a common default — flagged 1.7 % of all samples, mostly
> normal high-amplitude activity rather than artifacts.

---

## 8. If your numbers differ

| Symptom | Likely cause |
| --- | --- |
| Fewer than 600 epochs | Missing files, or R04/R08/R12 accidentally included |
| ~17 subjects instead of 16 | S017 downloaded but has only one run; it is excluded automatically |
| BA near 0.5 | Wrong runs (executed-movement R05/R06/R09 instead of imagery) |
| Epoch count far lower | Artifact threshold misconfigured |
| Import errors | Wrong Python — check `python scripts/doctor.py` |

---

## 9. Honest expectation setting

If you reproduce **0.6546 ± 0.002**, the pipeline is behaving as documented.

If you get a much **higher** number, be suspicious: it usually means a
methodological slip — training on test data, splitting by trial instead of by run,
or including the executed-movement runs. The scientific audit (§4) exists to catch
exactly these.

The 0.70 research target was not met. That is the result; it is reported as-is.
