# QUICKSTART — NeuroBridge Studio

Five minutes from opening the app to seeing real EEG drive a 3D brain.

---

## 1. Start the app

```powershell
.\neurobridge-studio.exe
```

Or `npm run tauri:dev` if you are working on the source.

The **Dashboard** opens with a synthetic EEG stream already running — 8 channels
at 250 Hz. That is the built-in generator, clearly marked as synthetic.

![Dashboard](docs/screenshots/01-dashboard-1920x1080.png)

---

## 2. Get some real EEG

```bash
python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
```

Downloads 4 recordings (~10 MB) from PhysioNet and verifies each SHA-256 against
the publisher's checksum list. Licence: ODC-By 1.0 — see [DATASET.md](DATASET.md).

---

## 3. Open BrainTwin Studio

Click **BrainTwin Studio** in the top navigation.

![BrainTwin Studio](docs/screenshots/20-braintwin-real-eeg.png)

Left: the anatomy tree (19 structures from BodyParts3D).  
Centre: the interactive brain — drag to rotate, scroll to zoom, right-drag to pan.  
Right: the data source, classification and band-power panels.

---

## 4. Load the recording

In the **EEG data source** panel:

1. Subject → **S004**
2. Run → **R03**
3. Click **Load recording**
4. Click **Play**

The footer changes from *"Synthetic data"* to
*"Recorded EEG replay · S004R03 · not clinically valid"*.

---

## 5. What you are looking at

| Panel | What it shows |
| --- | --- |
| **EEG data source** | Subject/run, transport, latency, licence |
| **BCI classification** | Predicted class, decision margin, confidence — or **Uncertain** if refused |
| **Measured band power** | The five EEG bands in µV², measured at the scalp |

The brain surface tint is driven by which frequency band carries the most power
at which electrodes. **This is a sensor-space illustration** — it is not a map of
brain activity. See [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md).

---

## 6. Try these

### Change the frequency band
Click **α Alpha** / **β Beta** / etc. in the top bar. The overlay re-tints from the
same recorded data — band power is genuinely different per band, so the change is
real, not decorative.

### See the classifier refuse
In **EEG data source**, drag **Abstain below margin** up to about 40, then click
**Load recording** again. The classification panel now reports
**Uncertain — rejected** with the reason, instead of asserting a label. That is
the intended safety behaviour for a BCI.

### Find the honest failure
Load subject **S003**. Its classifier sits at chance (balanced accuracy 0.500) —
the predictions will be near-random and often rejected. This subject is included
deliberately; see the per-subject table in [DATASET.md](DATASET.md) §4.

### Play with speed and seeking
Use **0.5× / 1× / 2×**, click anywhere on the progress bar to seek, or focus the
bar and use arrow keys.

---

## 7. Where the numbers come from

The classifier is **CSP + shrinkage LDA** trained per subject.

| Metric | Value |
| --- | --- |
| Cross-session balanced accuracy | **0.6546** |
| Within-run balanced accuracy | 0.6906 *(weak evidence)* |
| Subjects | 16 |

The 0.70 research target was **not** reached. That is reported plainly rather
than tuned away — see [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md) and
[EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md).

---

## 8. Next steps

- [INSTALL.md](INSTALL.md) — full setup and troubleshooting
- [DATASET.md](DATASET.md) — data, licence, channel requirements
- [EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md) — retrain and
  reproduce the published numbers
- [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md) — what this software is
  and is not
