# DATASET — EEG data used by NeuroBridge Studio

NeuroBridge Studio ships **no EEG recordings**. It runs on a built-in synthetic
generator until you provide real data. This document explains what real data the
app expects, where the published results came from, how to obtain it, and how to
verify it.

---

## 1. The dataset behind the published results

All classification numbers in this project come from one public dataset.

| | |
| --- | --- |
| Name | **EEG Motor Movement/Imagery Dataset** (eegmmidb) |
| Version | 1.0.0 |
| Publisher | PhysioNet |
| Author | Gerwin Schalk (BCI2000 developers) |
| DOI | [10.13026/C28G6P](https://doi.org/10.13026/C28G6P) |
| Licence | **Open Data Commons Attribution License v1.0 (ODC-By 1.0)** |
| Subjects | 109 total (this project used 17) |
| Format | EDF+ |
| Sampling rate | 160 Hz |
| Channels | 64 EEG + 1 annotation channel |
| Task | Motor movement and motor *imagery* |

### Required citation

> Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0).
> PhysioNet. RRID:SCR_007345. https://doi.org/10.13026/C28G6P

If you publish anything derived from this data, also cite the original BCI2000
paper:

> Schalk, G., McFarland, D.J., Hinterberger, T., Birbaumer, N., Wolpaw, J.R.
> BCI2000: A General-Purpose Brain-Computer Interface (BCI) System.
> *IEEE Transactions on Biomedical Engineering* 51(6):1034–1043, 2004.

### Licence terms — what ODC-By 1.0 allows

**Allowed:** use, redistribution, commercial use, modification.

**Required:** attribution (the citation above) and, where practical, a link to
the licence. You must not imply the publisher endorses you.

The full licence: https://opendatacommons.org/licenses/by/1-0/

---

## 2. Which runs this project uses

An eegmmidb recording is named `S<subject>R<run>.edf`, e.g. `S004R03.edf`.

| Runs | Task | What T1 / T2 mean |
| --- | --- | --- |
| **R03, R07, R11** | **Left vs right fist imagery** | T1 = right fist, T2 = left fist |
| R04, R08, R12 | Both fists vs both feet imagery | T1 = both fists, T2 = both feet |
| R01, R02 | Eyes open / closed baseline | no task |
| R05, R06, R09, R10, R13, R14 | *Executed* movement (not imagery) | — |

**NeuroBridge Studio currently exposes only the left-vs-right fist imagery task
(R03/R07/R11).** Mixing executed-movement runs into an imagery classifier would
be a methodological error, so the loader deliberately excludes them.

Each R03/R07/R11 file contains 15 trials (≈7 left, ≈8 right) in ~125 seconds.

---

## 3. Downloading the data

### Automatic (recommended)

```bash
python scripts/fetch_eegmmidb.py
```

Defaults: subjects `S001`–`S010`, imagery runs `R03 R04 R07 R08 R11 R12`.

Options:

```bash
# The exact subset used for the published results (16 usable subjects)
python scripts/fetch_eegmmidb.py --subjects 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16 \
                                 --runs R03,R07,R11

# Just enough to try it out (fastest, 4 files ≈ 10 MB)
python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
```

The script:

1. downloads `SHA256SUMS.txt` from the publisher;
2. downloads each `.edf` file;
3. **verifies the SHA-256 against the publisher's hash before writing it to disk**;
4. records the result in `data/eegmmidb/manifest.json`.

A file that fails verification is never saved, so a partial download cannot
silently become "valid data".

### Manual

1. Open <https://physionet.org/content/eegmmidb/1.0.0/>
2. Download `S004/S004R03.edf` and place it at `data/eegmmidb/S004/S004R03.edf`
   (that exact directory layout: `data/eegmmidb/<SUBJECT>/<SUBJECT><RUN>.edf`)
3. Verify against the publisher's checksum:
   ```bash
   sha256sum data/eegmmidb/S004/S004R03.edf
   # compare with the entry in https://physionet.org/files/eegmmidb/1.0.0/SHA256SUMS.txt
   ```

### Verifying an existing download

```bash
python scripts/fetch_eegmmidb.py    # re-checks cached files, re-downloads only on mismatch
```

The manifest at `data/eegmmidb/manifest.json` records every file's SHA-256 and
whether it verified.

---

## 4. Using the data in the app

1. Launch **NeuroBridge Studio**.
2. Go to **BrainTwin Studio**.
3. In the right rail, find the **EEG data source** panel.
4. Choose a **Subject** (e.g. `S004`) and a **Run** (`R03`).
5. Click **Load recording**.
6. Click **Play**.

The recording then drives the 3D overlay, the band-power readout, and (if a
trained model exists for that subject) the BCI classification panel.

### Controls

| Control | What it does |
| --- | --- |
| **Play / Pause** | Start or suspend playback; playback restarts from the current position |
| **Stop** (square) | Stop and return to the beginning |
| **Rewind** | Jump to the start |
| **Reload** (circular arrow) | Re-open the recording (also recovers a failed service) |
| **0.5× / 1× / 2×** | Playback speed |
| **Progress bar** | Click anywhere to seek |
| **Arrow keys** | With the progress bar focused, seek ±1 s |
| **Abstain below margin** | Raise it to see the *Uncertain* rejection state |

### Selection guidance

Not every subject is decodable. In the published evaluation, 3 of 16 subjects
were individually significant; several sat at chance.

| Subject | Cross-session balanced accuracy |
| --- | --- |
| `S004` | **0.897** (p = 0.0025) — best, used in the demo |
| `S007` | 0.800 (p = 0.0015) |
| `S010` | 0.786 (p = 0.0195) |
| `S003` | 0.500 — **at chance**, useful to see an honest failure |

If you want a visible, convincing demonstration, use **S004**. If you want to see
the classifier correctly decline, use **S003** — it will still emit low-margin,
frequently rejected predictions.

---

## 5. Known limitation: playback restarts every ~3 minutes

A single eegmmidb recording is **~123 seconds** long. 30 minutes of continuous
playback therefore requires the app to loop the file about 15 times.

**Behaviour today:** when playback reaches the end, the transport enters the
`Ended` state and stops. You click **Play** (or **Rewind** then **Play**) to
loop.

This was verified over a real 30-minute wall-clock run: each loop resumed
correctly, with 0 stalls and 0 errors (`docs/nb002e-stability-wallclock.json`).
It is a *restart*, not a continuous seamless loop.

**Why it was not changed for 0.1.0:** automatic looping is a small change, but
the replay transport is on the critical path of a milestone that had just been
signed off. Per the release authorisation, no large refactor of the replay engine
was performed. This is recorded as a known limitation rather than silently
"fixed".

---

## 6. File format and channel requirements

### Reading real files

The app's own EDF/EDF+ reader (`src/core/eeg/edf.ts`) handles:

- **EDF** and **EDF+** (`EDF+C` continuous, `EDF+D` discontinuous declared)
- 16-bit integer samples with the standard physical scaling
- A separate `EDF Annotations` channel (TAL time-stamped annotation lists),
  including the BCI2000 convention of packing two characters per 16-bit sample
- Non-16-bit-per-record channels (e.g. the 80-sample annotation channel above)
- Tags that are padded with dots (`Fc5.`, `C3..`)

It reports rather than hides: unknown units, flat channels, truncated files and
malformed annotations all produce explicit warnings.

### What the pipeline needs

| Requirement | Value used here | Notes |
| --- | --- | --- |
| Unit | µV | Other units are converted, `unknown` produces a warning |
| Sampling rate | 160 Hz nominal | Any rate works; the filters scale to it |
| Minimum rate | > 2 × 45 Hz | The band-pass reaches 45 Hz, so ≥ 90 Hz is required |
| Channels | At least one of the motor montage | See below |
| Annotation channel | Required for **classification** | Without events there are no trials to label |
| Trial markers | `T1` / `T2` in R03/R07/R11 | Mapped to right_fist / left_fist |

### Motor montage

Classification uses these 15 electrodes (spelled as they appear in `MOTOR_CHANNELS`
in `py/nb_eeg/epochs.py`; matching is case-insensitive):

`C3 C4 Cz Cp3 Cp4 Cpz Fc3 Fc4 Fcz C1 C2 F3 F4 P3 P4`

A file that lacks them will open for visualisation but classification will fall
back to whatever subset is present (and will likely be meaningless). This is not
silently accepted as valid — the montage actually used is reported in the
recording metadata.

### BrainTwin overlay mapping

The 3D brain has eight electrode markers (Fp1 Fp2 F3 F4 C3 C4 P3 O1). The
15-channel motor montage is projected onto the nearest marker **of the same
hemisphere**:

| Source channel | Marker lit |
| --- | --- |
| C3, C1 | C3 |
| C4, C2, CP4, P4 | C4 |
| CP3, P3 | P3 |
| FC3, F3 | F3 |
| FC4, F4 | F4 |
| Cz, CPz, FCz | *(none — midline, contributes only to the averaged band emphasis)* |

**This is a sensor-space illustration.** Lighting up the "left parietal" mesh does
**not** mean the left parietal lobe is active — see
[SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md).

---

## 7. Using your own data

Any EDF/EDF+ file can be opened **for visualisation**. For **classification** you
need:

1. An annotation channel with event codes matching the task you are decoding.
2. Trials long enough for the 0.5–3.5 s epoch window.
3. No more than 10 % of an epoch contaminated by artifacts (the pipeline drops
   the rest and reports how many).

A different task or montage requires a new model — the shipped models are trained
on eegmmidb left-vs-right fist imagery and will not transfer to other data.

---

## 8. Licence compliance reminder

If you redistribute the eegmmidb files, you must keep the ODC-By 1.0 attribution:

> Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0).
> PhysioNet. https://doi.org/10.13026/C28G6P

NeuroBridge Studio's own Release Candidate package **does not include** any EEG
data (see `docs/R4-LICENCE-REVIEW.md` §8), so downloading is the developer's own
step and the attribution obligation sits with them.

