"""
Individual calibration: subject-specific training with leakage-proof splits.

The whole point of this module is to make it *hard* to accidentally evaluate a
model on data it was trained on. The split functions are exhaustive and
explicit, and `evaluate_subject` reports which split was used in its results.

Split strategies
----------------
`run_holdout`   : train on some runs, test on a disjoint run of the same subject.
                  This is the "cross-session" test the milestone asks for: the
                  test run is a separate recording session with its own electrode
                  setup and drift.
`block_holdout` : intra-run temporal split - train on the first fraction of
                  trials of each run, test on the remainder. Used when there are
                  too few runs; explicitly weaker evidence than run holdout.
`kfold_grouped`: GroupKFold over runs, for a variance estimate.

Training-set isolation is asserted, not assumed: `assert_disjoint` verifies that
no test epoch shares a (subject, run, onset) key with any training epoch.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .classifier import (
    ClassifierResult,
    MotorImageryClassifier,
    balanced_accuracy,
    confusion_matrix,
)
from .epochs import Epoch, EpochSet


class LeakageError(RuntimeError):
    """Raised when a proposed split would share trials between train and test."""


def _key(epoch: Epoch) -> tuple[str, str, str]:
    # Onsets are rounded so floating-point noise cannot create a false "distinct"
    # trial that is really the same one.
    return (epoch.subject, epoch.run, f"{epoch.onset:.3f}")


def assert_disjoint(train: EpochSet, test: EpochSet) -> None:
    """Fail loudly if any trial appears in both sets."""
    train_keys = {_key(e) for e in train.epochs}
    overlap = train_keys & {_key(e) for e in test.epochs}
    if overlap:
        raise LeakageError(
            f"{len(overlap)} trials appear in both train and test, e.g. {sorted(overlap)[:3]}"
        )


def subject_epochs(es: EpochSet, subject: str) -> EpochSet:
    return EpochSet(
        epochs=[e for e in es.epochs if e.subject == subject],
        channel_names=es.channel_names,
        sample_rate=es.sample_rate,
        config=es.config,
        preprocessing=es.preprocessing,
        source_file=es.source_file,
    )


def run_holdout(es: EpochSet, test_run: str) -> tuple[EpochSet, EpochSet]:
    """
    Split by recording run: all trials of `test_run` become the test set.

    This is cross-session validation when the held-out run is a different
    recording than the training runs.
    """
    train = [e for e in es.epochs if e.run != test_run]
    test = [e for e in es.epochs if e.run == test_run]
    if not train or not test:
        raise ValueError(f"run holdout left an empty set (train={len(train)}, test={len(test)})")
    result = (
        _subset(es, train),
        _subset(es, test),
    )
    assert_disjoint(*result)
    return result


def block_holdout(es: EpochSet, train_fraction: float = 0.5) -> tuple[EpochSet, EpochSet]:
    """Temporal split within each run: earlier trials train, later trials test."""
    train: list[Epoch] = []
    test: list[Epoch] = []
    runs = sorted({e.run for e in es.epochs})
    for run in runs:
        run_epochs = sorted([e for e in es.epochs if e.run == run], key=lambda e: e.onset)
        cutoff = int(len(run_epochs) * train_fraction)
        train.extend(run_epochs[:cutoff])
        test.extend(run_epochs[cutoff:])
    if not train or not test:
        raise ValueError("block holdout left an empty set")
    result = (_subset(es, train), _subset(es, test))
    assert_disjoint(*result)
    return result


def _subset(es: EpochSet, epochs: list[Epoch]) -> EpochSet:
    return EpochSet(
        epochs=list(epochs),
        channel_names=es.channel_names,
        sample_rate=es.sample_rate,
        config=es.config,
        preprocessing=es.preprocessing,
        source_file=es.source_file,
        dropped=dict(es.dropped),
    )


@dataclass
class EvaluationResult:
    """Outcome of one calibrated evaluation."""

    subject: str
    split: str
    train_trials: int
    test_trials: int
    train_classes: dict[str, int]
    test_classes: dict[str, int]
    confusion: dict
    rejection_rate: float
    accepted: int
    rejected: int
    accepted_balanced_accuracy: float
    all_balanced_accuracy: float
    reject_below: float
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "subject": self.subject,
            "split": self.split,
            "trainTrials": self.train_trials,
            "testTrials": self.test_trials,
            "trainClasses": self.train_classes,
            "testClasses": self.test_classes,
            "confusion": self.confusion,
            "rejection": {
                "rate": self.rejection_rate,
                "accepted": self.accepted,
                "rejected": self.rejected,
                "threshold": self.reject_below,
            },
            "balancedAccuracy": {
                "acceptedOnly": self.accepted_balanced_accuracy,
                "allTrials": self.all_balanced_accuracy,
            },
            "notes": self.notes,
        }


def evaluate_subject(
    es: EpochSet,
    subject: str,
    *,
    test_run: str | None = None,
    train_fraction: float = 0.5,
    reject_below: float = 1.0,
    csp_components: int = 4,
) -> tuple[EvaluationResult, MotorImageryClassifier]:
    """
    Calibrate on one subject and evaluate on held-out trials.

    `test_run` selects cross-run (cross-session) validation; otherwise a temporal
    block split within runs is used.
    """
    from .classifier import CspConfig

    data = subject_epochs(es, subject)
    if len(data.epochs) == 0:
        raise ValueError(f"no epochs for subject {subject}")

    notes: list[str] = []
    if test_run is not None:
        train, test = run_holdout(data, test_run)
        split_desc = f"run-holdout (test={test_run})"
        notes.append("Cross-session: the test run is a separate recording session.")
    else:
        train, test = block_holdout(data, train_fraction)
        split_desc = f"temporal-block (train={train_fraction:.0%} of each run)"
        notes.append(
            "Within-run temporal split. Weaker evidence than run holdout: "
            "adjacent trials are correlated in time."
        )

    clf = MotorImageryClassifier(
        csp=CspConfig(n_csp_components=csp_components),
        reject_below=reject_below,
        sample_rate=data.sample_rate,
    )
    clf.fit(train.X, train.y)

    results: list[ClassifierResult] = clf.classify(test.X)
    y_true = test.y
    y_pred = np.array([r.label for r in results])
    accepted_mask = np.array([not r.rejected for r in results])

    confusion = confusion_matrix(y_true, y_pred)
    accepted = int(accepted_mask.sum())
    rejected = int(len(results) - accepted)
    rejection_rate = rejected / len(results) if results else 0.0

    if accepted >= 2:
        accepted_ba = balanced_accuracy(y_true[accepted_mask], y_pred[accepted_mask])
    else:
        accepted_ba = float("nan")
        notes.append("Too few accepted trials to compute accepted-only accuracy.")

    return (
        EvaluationResult(
            subject=subject,
            split=split_desc,
            train_trials=len(train.epochs),
            test_trials=len(test.epochs),
            train_classes=train.class_counts(),
            test_classes=test.class_counts(),
            confusion=confusion,
            rejection_rate=rejection_rate,
            accepted=accepted,
            rejected=rejected,
            accepted_balanced_accuracy=accepted_ba,
            all_balanced_accuracy=float(confusion["balanced_accuracy"]),
            reject_below=reject_below,
            notes=notes,
        ),
        clf,
    )


def cross_session_summary(results: list[EvaluationResult]) -> dict:
    """Aggregate per-subject results into the numbers the report needs."""
    if not results:
        return {"subjects": 0}
    bas = np.array([r.all_balanced_accuracy for r in results], dtype=float)
    accepted_bas = np.array([r.accepted_balanced_accuracy for r in results], dtype=float)
    rejection = np.array([r.rejection_rate for r in results], dtype=float)
    finite_accepted = accepted_bas[np.isfinite(accepted_bas)]
    return {
        "subjects": len(results),
        "meanBalancedAccuracy": float(bas.mean()),
        "medianBalancedAccuracy": float(np.median(bas)),
        "minBalancedAccuracy": float(bas.min()),
        "maxBalancedAccuracy": float(bas.max()),
        "subjectsAboveChance": int((bas > 0.5).sum()),
        "meanAcceptedBalancedAccuracy": float(finite_accepted.mean()) if finite_accepted.size else float("nan"),
        "meanRejectionRate": float(rejection.mean()),
        "totalTestTrials": int(sum(r.test_trials for r in results)),
        "perSubject": [r.to_dict() for r in results],
    }
