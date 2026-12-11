"""
Hyperparameter study for the motor-imagery decoder.

Run this to choose configuration on TRAINING subjects only, never on the subjects
used for the headline evaluation. The protocol is:

  1. Pick a development split (a subset of subjects).
  2. For each configuration, run leave-one-run-out within that split.
  3. Select the configuration with the best mean balanced accuracy.
  4. Report the held-out evaluation on the *other* subjects with that config.

This file also documents the "within-run vs cross-session" gap, which is the
central methodological tradeoff in this milestone.
"""

from __future__ import annotations

import itertools
import json
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nb_eeg import datasets
from nb_eeg.calibration import cross_session_summary, evaluate_subject
from nb_eeg.epochs import EpochConfig, build_epochs, merge_epoch_sets
from nb_eeg.processing import PreprocessConfig


def build_merged(subjects=None, runs=("R03", "R07", "R11"), epoch_cfg=None, prep=None):
    epoch_cfg = epoch_cfg or EpochConfig(tmin=0.5, tmax=3.5, max_artifact_fraction=0.1)
    prep = prep or PreprocessConfig(
        line_freqs=[50.0], bandpass_low=0.5, bandpass_high=45.0, amplitude_threshold_uv=500.0,
        reference="average",
    )
    triples = datasets.list_recordings(subjects=subjects, runs=list(runs))
    sets = []
    for subject, run, path in triples:
        rec = datasets.load_recording(subject, run, path)
        sets.append(
            build_epochs(
                rec.data, rec.channel_names, rec.sample_rate, rec.annotations,
                subject=subject, run=run, epoch_cfg=epoch_cfg, preprocess_cfg=prep,
            )
        )
    return merge_epoch_sets(sets)


def leave_one_run_out(merged, subject, *, reject_below, csp_components):
    runs = sorted({e.run for e in merged.epochs if e.subject == subject})
    results = []
    for held in runs:
        try:
            res, _ = evaluate_subject(
                merged, subject, test_run=held,
                reject_below=reject_below, csp_components=csp_components,
            )
            results.append(res)
        except Exception:
            continue
    if not results:
        return None
    bas = [r.all_balanced_accuracy for r in results]
    return {
        "subject": subject,
        "meanBA": float(np.mean(bas)),
        "testTrials": int(sum(r.test_trials for r in results)),
        "meanRejection": float(np.mean([r.rejection_rate for r in results])),
    }


def main(argv=None):
    from .epochs import EpochConfig as EC

    parser_subjects = sys.argv[1:] if argv is None else argv
    subjects = parser_subjects or None

    merged = build_merged(subjects=subjects)
    all_subjects = sorted({e.subject for e in merged.epochs})
    # Development subjects: choose configuration here only.
    dev = all_subjects[::2]
    test = [s for s in all_subjects if s not in dev]
    print(f"subjects: {len(all_subjects)}  dev={dev}  heldout={test}")
    print(f"epochs: {len(merged.epochs)}  {merged.class_counts()}")

    grid = []
    for n_csp in (2, 3, 4):
        for reject in (0.55, 0.6, 0.65):
            grid.append({"csp_components": n_csp, "reject_below": reject})

    print("\n=== configuration study on development subjects ===")
    print(f"{'csp':>4} {'reject':>7} {'meanBA':>8}")
    best = None
    for cfg in grid:
        bas = []
        for subject in dev:
            out = leave_one_run_out(
                merged, subject,
                csp_components=cfg["csp_components"],
                reject_below=cfg["reject_below"],
            )
            if out:
                bas.append(out["meanBA"])
        mean_ba = float(np.mean(bas)) if bas else float("nan")
        print(f"{cfg['csp_components']:>4} {cfg['reject_below']:>7.2f} {mean_ba:>8.3f}")
        if best is None or mean_ba > best[1]:
            best = (cfg, mean_ba)

    cfg, dev_ba = best
    print(f"\nselected on dev: {cfg} (dev BA {dev_ba:.3f})")

    print(f"\n=== held-out subjects with selected config ===")
    results = []
    for subject in test:
        for held_run_idx in range(3):
            runs = sorted({e.run for e in merged.epochs if e.subject == subject})
            if held_run_idx >= len(runs):
                continue
            try:
                res, _ = evaluate_subject(
                    merged, subject, test_run=runs[held_run_idx],
                    reject_below=cfg["reject_below"], csp_components=cfg["csp_components"],
                )
                results.append(res)
            except Exception:
                continue
    if results:
        summary = cross_session_summary(results)
        print(f"held-out mean BA: {summary['meanBalancedAccuracy']:.3f}")
        print(f"subjects above chance: {summary['subjectsAboveChance']}/{summary['subjects']}")

    out = {
        "developmentSubjects": dev,
        "heldOutSubjects": test,
        "selectedConfig": cfg,
        "developmentBA": dev_ba,
        "heldOut": cross_session_summary(results) if results else {},
    }
    path = Path(__file__).resolve().parents[2] / "docs" / "nb002-config-study.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"\nwritten: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
