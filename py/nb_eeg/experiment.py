"""
End-to-end experiment runner for NB-UI-002.

Produces a reproducible JSON report with everything the milestone requires:
dataset provenance and licence, sampling rate and channels, preprocessing
configuration, train/test split, classification results, confusion matrix,
balanced accuracy, rejection rate, cross-session performance and end-to-end
latency.

Design notes
------------
* Balanced accuracy is the primary metric (the task is balanced, but BA is
  robust to any imbalance in surviving trials after artifact rejection).
* Both a "run-holdout" (cross-session) and a "block-holdout" result are
  reported. If the cross-session number is lower, it stays in the report: the
  point is honest measurement, not a flattering headline.
* A permutation test is run on the held-out predictions so a lucky subject
  cannot be mistaken for a working decoder.

Usage:
    python -m nb_eeg.experiment --output docs/nb002-report.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import asdict
from pathlib import Path

import numpy as np

from . import datasets
from .calibration import (
    EvaluationResult,
    cross_session_summary,
    evaluate_subject,
)
from .classifier import balanced_accuracy
from .epochs import EpochConfig, build_epochs, merge_epoch_sets
from .processing import PreprocessConfig

# Left vs right fist imagery runs.
IMAGERY_RUNS = ["R03", "R07", "R11"]


def perm_test_balanced_accuracy(
    y_true: np.ndarray, y_pred: np.ndarray, n_permutations: int = 2000, seed: int = 20260101
) -> dict:
    """
    Permutation test: how often does a shuffled labelling reach this BA?

    Guards against reporting a decoder that is only as good as chance.
    """
    observed = balanced_accuracy(y_true, y_pred)
    rng = np.random.default_rng(seed)
    null = np.empty(n_permutations)
    for i in range(n_permutations):
        shuffled = rng.permutation(y_pred)
        null[i] = balanced_accuracy(y_true, shuffled)
    p_value = float((np.sum(null >= observed) + 1) / (n_permutations + 1))
    return {
        "observed": float(observed),
        "pValue": p_value,
        "nullMean": float(null.mean()),
        "nullP95": float(np.percentile(null, 95)),
        "permutations": n_permutations,
    }


def aggregate_subject_runs(
    subject: str, per_run: list[EvaluationResult], reject_below: float
) -> EvaluationResult:
    """
    Combine leave-one-run-out folds into a single per-subject result.

    The confusion matrix is summed over folds, which is the correct way to pool
    cross-validation results: averaging per-fold accuracies would weight folds
    equally regardless of how many trials they contributed.
    """
    labels = sorted({label for r in per_run for label in r.confusion["labels"]})
    index = {label: i for i, label in enumerate(labels)}
    matrix = np.zeros((len(labels), len(labels)), dtype=int)
    for r in per_run:
        m = np.array(r.confusion["matrix"], dtype=int)
        for i, row_label in enumerate(r.confusion["labels"]):
            for j, col_label in enumerate(r.confusion["labels"]):
                matrix[index[row_label], index[col_label]] += m[i, j]

    truth: list[str] = []
    pred: list[str] = []
    for i, label in enumerate(labels):
        for j, other in enumerate(labels):
            truth.extend([label] * int(matrix[i, j]))
            pred.extend([other] * int(matrix[i, j]))

    accepted = sum(r.accepted for r in per_run)
    rejected = sum(r.rejected for r in per_run)
    total = accepted + rejected
    accepted_bas = [r.accepted_balanced_accuracy for r in per_run if np.isfinite(r.accepted_balanced_accuracy)]

    return EvaluationResult(
        subject=subject,
        split=f"leave-one-run-out ({len(per_run)} folds)",
        train_trials=int(np.mean([r.train_trials for r in per_run])),
        test_trials=total,
        train_classes=per_run[0].train_classes,
        test_classes=per_run[0].test_classes,
        confusion={
            "labels": labels,
            "matrix": matrix.tolist(),
            "balanced_accuracy": balanced_accuracy(np.array(truth), np.array(pred)),
            "accuracy": float(matrix.trace() / matrix.sum()) if matrix.sum() else float("nan"),
            "n": total,
        },
        rejection_rate=rejected / total if total else 0.0,
        accepted=accepted,
        rejected=rejected,
        accepted_balanced_accuracy=float(np.mean(accepted_bas)) if accepted_bas else float("nan"),
        all_balanced_accuracy=float(balanced_accuracy(np.array(truth), np.array(pred))),
        reject_below=reject_below,
        notes=[
            f"Leave-one-run-out over {len(per_run)} held-out runs; pooled confusion matrix.",
            "All trials are used for testing exactly once and never train the fold that tests them.",
        ],
    )


def run_experiment(
    subjects: list[str] | None = None,
    *,
    run_holdout_run: str = "R11",
    reject_below: float = 0.6,
    csp_components: int = 4,
) -> dict:
    started = time.perf_counter()

    availability = datasets.describe_availability()
    triples = datasets.list_recordings(runs=IMAGERY_RUNS, subjects=subjects)
    if not triples:
        raise SystemExit(
            "No EDF files found. Run: python scripts/fetch_eegmmidb.py"
        )

    preprocess_cfg = PreprocessConfig(
        line_freqs=[50.0],
        line_q=30.0,
        bandpass_low=0.5,
        bandpass_high=45.0,
        bandpass_order=4,
        amplitude_threshold_uv=500.0,
        reference="average",
    )
    epoch_cfg = EpochConfig(tmin=0.5, tmax=3.5, max_artifact_fraction=0.1)

    per_file: list[dict] = []
    epoch_sets = []
    load_started = time.perf_counter()
    total_samples = 0

    for subject, run, path in triples:
        rec = datasets.load_recording(subject, run, path)
        total_samples += rec.data.shape[1]
        es = build_epochs(
            rec.data,
            rec.channel_names,
            rec.sample_rate,
            rec.annotations,
            subject=subject,
            run=run,
            epoch_cfg=epoch_cfg,
            preprocess_cfg=preprocess_cfg,
        )
        es.source_file = f"{subject}{run}.edf"
        epoch_sets.append(es)
        per_file.append(
            {
                "file": f"{subject}/{subject}{run}.edf",
                "subject": subject,
                "run": run,
                "channels": len(rec.channel_names),
                "sampleRate": rec.sample_rate,
                "durationSeconds": round(rec.duration_seconds, 3),
                "annotations": len(rec.annotations),
                "epochsKept": len(es.epochs),
                "epochsDropped": dict(es.dropped),
                "classes": es.class_counts(),
            }
        )
    load_seconds = time.perf_counter() - load_started

    merged = merge_epoch_sets(epoch_sets)
    all_subjects = sorted({e.subject for e in merged.epochs})
    channels = merged.channel_names

    # ---------------------------------------------------------------- evaluate
    block_results: list[EvaluationResult] = []
    session_results: list[EvaluationResult] = []
    within_session_results: list[EvaluationResult] = []
    permutation: dict[str, dict] = {}
    models_saved: list[str] = []
    model_dir = Path(__file__).resolve().parents[2] / "data" / "models"
    model_dir.mkdir(parents=True, exist_ok=True)

    eval_started = time.perf_counter()

    for subject in all_subjects:
        try:
            # (1) Within-run temporal split - uses every trial, but is the
            # weakest evidence because adjacent trials are correlated.
            block_res, block_clf = evaluate_subject(
                merged,
                subject,
                train_fraction=0.7,
                reject_below=reject_below,
                csp_components=csp_components,
            )
            block_results.append(block_res)

            # (2) Leave-one-run-out: average over holding out EACH run in turn.
            # This uses all trials and givens an honest session-generalisation
            # estimate rather than a single lucky/unlucky run.
            runs_for_subject = sorted({e.run for e in merged.epochs if e.subject == subject})
            per_run: list[EvaluationResult] = []
            for held in runs_for_subject:
                try:
                    res, _clf = evaluate_subject(
                        merged,
                        subject,
                        test_run=held,
                        reject_below=reject_below,
                        csp_components=csp_components,
                    )
                    per_run.append(res)
                except Exception:  # noqa: BLE001 - a run may be degenerate
                    continue
            if per_run:
                within_session_results.extend(per_run)
                # Aggregate leave-one-run-out into one entry per subject.
                session_results.append(
                    aggregate_subject_runs(subject, per_run, reject_below)
                )

                # Permutation test on the concatenated held-out predictions of
                # the run used for the headline cross-session figure.
                from .calibration import run_holdout, subject_epochs

                test_run = run_holdout_run if run_holdout_run in runs_for_subject else runs_for_subject[-1]
                sub = subject_epochs(merged, subject)
                _train, test = run_holdout(sub, test_run)
                holdout_res, holdout_clf = evaluate_subject(
                    merged, subject, test_run=test_run, reject_below=reject_below,
                    csp_components=csp_components,
                )
                preds = np.array([r.label for r in holdout_clf.classify(test.X)])
                permutation[subject] = perm_test_balanced_accuracy(test.y, preds)

                model_path = model_dir / f"{subject}_motor-imagery-v1.npz"
                holdout_clf.save(model_path)
                models_saved.append(str(model_path.relative_to(Path(__file__).resolve().parents[2])))
        except Exception as error:  # noqa: BLE001 - report, do not abort the study
            per_file.append({"subject": subject, "error": str(error)})
            continue
    eval_seconds = time.perf_counter() - eval_started

    total_seconds = time.perf_counter() - started

    def summarise(results: list[EvaluationResult]) -> dict:
        if not results:
            return {"subjects": 0}
        summary = cross_session_summary(results)
        for entry in summary.get("perSubject", []):
            entry["permutation"] = permutation.get(entry["subject"])
        return summary

    report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "milestone": "NB-UI-002",
        "dataset": {
            **datasets.DATASET_INFO,
            "runsUsed": IMAGERY_RUNS,
            "task": "left-fist vs right-fist motor imagery (T1 vs T2 in R03/R07/R11)",
            "filesOnDisk": availability["files"],
            "subjectsOnDisk": len(availability["subjects"]),
            "bytesOnDisk": availability["totalBytes"],
            "perFile": per_file,
        },
        "montage": {
            "channels": channels,
            "channelCount": len(channels),
            "sampleRate": merged.sample_rate,
            "samplesTotal": int(total_samples),
            "epochSeconds": round(epoch_cfg.tmax - epoch_cfg.tmin, 3),
            "epochsTotal": len(merged.epochs),
            "classCounts": merged.class_counts(),
        },
        "preprocessing": asdict(preprocess_cfg),
        "epoching": asdict(epoch_cfg),
        "classifier": {
            "pipeline": "CSP + shrinkage LDA",
            "cspComponents": csp_components,
            "featureBand": "8-30 Hz",
            "rejectBelow": reject_below,
            "modelFiles": models_saved,
        },
        "results": {
            "withinRunTemporalSplit": summarise(block_results),
            "crossSessionRunHoldout": summarise(session_results),
        },
        "latency": {
            "dataLoadSeconds": round(load_seconds, 3),
            "modelFitAndEvaluateSeconds": round(eval_seconds, 3),
            "totalExperimentSeconds": round(total_seconds, 3),
            "files": len(triples),
            "perFileSeconds": round(load_seconds / len(triples), 3) if triples else None,
        },
    }
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the NB-UI-002 motor imagery experiment.")
    parser.add_argument("--output", default="docs/nb002-report.json")
    parser.add_argument("--subjects", default="", help="comma list, blank = all on disk")
    parser.add_argument("--holdout-run", default="R11", help="run held out for cross-session test")
    parser.add_argument("--reject-below", type=float, default=0.6)
    parser.add_argument("--csp-components", type=int, default=4)
    args = parser.parse_args(argv)

    subjects = [s.strip() for s in args.subjects.split(",") if s.strip()] or None
    report = run_experiment(
        subjects,
        run_holdout_run=args.holdout_run,
        reject_below=args.reject_below,
        csp_components=args.csp_components,
    )

    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    cross = report["results"]["crossSessionRunHoldout"]
    block = report["results"]["withinRunTemporalSplit"]
    print(f"files        : {len(report['dataset']['perFile'])}")
    print(f"subjects     : {cross.get('subjects', 0)}")
    print(f"epochs       : {report['montage']['epochsTotal']}  {report['montage']['classCounts']}")
    print(f"cross-session BA : {cross.get('meanBalancedAccuracy', float('nan')):.3f}")
    print(f"within-run  BA   : {block.get('meanBalancedAccuracy', float('nan')):.3f}")
    print(f"rejection rate   : {cross.get('meanRejectionRate', float('nan')):.3f}")
    print(f"report       : {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
