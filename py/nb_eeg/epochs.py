"""
Epoching and dataset assembly for the motor-imagery classifier.

The dataset is the PhysioNet EEG Motor Movement/Imagery Dataset (eegmmidb 1.0.0).
Only the *imagery* runs are used:

    R03, R07, R11 : T1 = imagine left fist,  T2 = imagine right fist
    R04, R08, R12 : T1 = imagine both fists, T2 = imagine both feet

To keep the task well-posed, the first batch classifies **left vs right fist
imagery** (runs R03/R07/R11), which is the canonical 2-class motor-imagery task.

Leakage guards, enforced here rather than left to the caller:
  * epoching is per event with a fixed window *after* the cue;
  * an epoch that overlaps a different event's window is dropped;
  * epochs overlapping detected artifacts are dropped;
  * run/subject membership travels with each epoch so the splitter can enforce
    "train and test never share a run" if asked.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable, Sequence

import numpy as np

from .processing import ArtifactWindow, PreprocessConfig, preprocess

# Channels used for motor imagery. Contralateral sensorimotor areas (C3/C4 and
# neighbouring electrodes) carry the mu/beta desynchronisation that the
# classifier exploits. Using a focused montage is deliberate: a full 64-channel
# model would mostly learn noise from a few hundred trials.
MOTOR_CHANNELS = [
    "C3", "C4", "Cz",
    "Cp3", "Cp4", "Cpz",
    "Fc3", "Fc4", "Fcz",
    "C1", "C2", "F3", "F4", "P3", "P4",
]

# Event codes per run type.
#
# eegmmidb annotates every cue with T0 (rest) / T1 / T2, and the *meaning* of
# T1 and T2 depends on the run:
#   R03, R07, R11 : T1 = imagine left fist,  T2 = imagine right fist
#   R04, R08, R12 : T1 = imagine both fists, T2 = imagine both feet
# Mapping codes to semantic labels here keeps downstream code independent of the
# raw code T1/T2 and makes it impossible to mix the two task families silently.
RUN_LABELS: dict[str, dict[str, str]] = {
    "R03": {"T2": "left_fist", "T1": "right_fist"},
    "R07": {"T2": "left_fist", "T1": "right_fist"},
    "R11": {"T2": "left_fist", "T1": "right_fist"},
    "R04": {"T1": "both_fists", "T2": "both_feet"},
    "R08": {"T1": "both_fists", "T2": "both_feet"},
    "R12": {"T1": "both_fists", "T2": "both_feet"},
}

# Kept for readability at call sites: which run families exist.
RUN_TASKS = {run: set(mapping.values()) for run, mapping in RUN_LABELS.items()}


@dataclass
class EpochConfig:
    """Trial extraction parameters."""

    # Window relative to cue onset. Motor imagery ERD develops within ~0.5 s and
    # persists; 0.5-3.5 s is the standard, avoiding the visual-evoked transient.
    tmin: float = 0.5
    tmax: float = 3.5
    # Discard epochs whose window overlaps an artifact by more than this share.
    max_artifact_fraction: float = 0.1
    # Discard epochs that overlap another event's window.
    min_guard_seconds: float = 0.0


@dataclass
class Epoch:
    """One labelled trial."""

    subject: str
    run: str
    onset: float
    label: str
    data: np.ndarray  # (n_channels, n_samples), microvolts, filtered
    artifact_fraction: float = 0.0


@dataclass
class EpochSet:
    """A labelled collection of trials plus the provenance needed for reporting."""

    epochs: list[Epoch]
    channel_names: list[str]
    sample_rate: float
    config: EpochConfig
    preprocessing: PreprocessConfig
    source_file: str = ""
    dropped: dict[str, int] = field(default_factory=dict)

    @property
    def X(self) -> np.ndarray:
        if not self.epochs:
            return np.zeros((0, len(self.channel_names), 0))
        return np.stack([e.data for e in self.epochs])

    @property
    def y(self) -> np.ndarray:
        return np.array([e.label for e in self.epochs])

    def class_counts(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for e in self.epochs:
            out[e.label] = out.get(e.label, 0) + 1
        return out

    def groups(self, key: str = "run") -> np.ndarray:
        """Group id per epoch (run or subject), for grouped cross-validation."""
        if key == "run":
            return np.array([f"{e.subject}_{e.run}" for e in self.epochs])
        return np.array([e.subject for e in self.epochs])


def normalise_channel(name: str) -> str:
    return name.strip().rstrip(".").upper()


def select_montage(
    data: np.ndarray, channel_names: Sequence[str], wanted: Sequence[str] = MOTOR_CHANNELS
) -> tuple[np.ndarray, list[str]]:
    """Pick the requested channels, preserving the caller's order."""
    index = {normalise_channel(n): i for i, n in enumerate(channel_names)}
    rows: list[np.ndarray] = []
    kept: list[str] = []
    for target in wanted:
        key = normalise_channel(target)
        if key in index:
            rows.append(data[index[key]])
            kept.append(key)
    if not rows:
        raise ValueError("none of the requested montage channels are present")
    return np.vstack(rows), kept


def build_epochs(
    raw: np.ndarray,
    channel_names: Sequence[str],
    sample_rate: float,
    annotations: Sequence[tuple[float, float, str]],
    *,
    subject: str,
    run: str,
    epoch_cfg: EpochConfig,
    preprocess_cfg: PreprocessConfig,
) -> EpochSet:
    """
    Turn a continuous recording into labelled epochs.

    `raw` is (n_channels, n_samples) in microvolts in the ORIGINAL channel order;
    filtering happens after montage selection so unused channels cost nothing.
    """
    montage, kept_names = select_montage(raw, channel_names)

    cleaned, artifacts, _report = preprocess(montage, sample_rate, preprocess_cfg, kept_names)

    n_samples = cleaned.shape[1]
    start_off = int(round(epoch_cfg.tmin * sample_rate))
    end_off = int(round(epoch_cfg.tmax * sample_rate))
    width = end_off - start_off
    if width <= 0:
        raise ValueError("tmin/tmax produce an empty epoch window")

    # Artifact mask for the montage epochs (any channel contaminated).
    art = np.zeros(n_samples, dtype=bool)
    for a in artifacts:
        lo, hi = max(0, a.start_sample), min(n_samples, a.end_sample)
        if hi > lo:
            art[lo:hi] = True

    # Build a guard mask around other events so epoch windows never overlap.
    events = [(float(o), float(d), str(c)) for o, d, c in annotations if c]
    events.sort(key=lambda t: t[0])

    epoch_list: list[Epoch] = []
    dropped = {"out_of_range": 0, "artifact": 0, "overlap": 0, "label": 0, "empty": 0}

    for onset, _duration, code in events:
        # Map the raw T1/T2 code to a semantic label for this run family.
        label = RUN_LABELS.get(run, {}).get(code)
        if label is None:
            dropped["label"] += 1
            continue

        start = int(round((onset + epoch_cfg.tmin) * sample_rate))
        stop = start + width
        if start < 0 or stop > n_samples:
            dropped["out_of_range"] += 1
            continue

        # Reject epochs that overlap a *different* event's cue+window.
        overlapped = False
        for other_onset, _d, _c in events:
            if other_onset == onset:
                continue
            other_start = int(round((other_onset + epoch_cfg.tmin) * sample_rate))
            other_stop = other_start + width
            if start < other_stop and other_start < stop:
                overlapped = True
                break
        if overlapped:
            dropped["overlap"] += 1
            continue

        fraction = float(art[start:stop].mean()) if width else 0.0
        if fraction > epoch_cfg.max_artifact_fraction:
            dropped["artifact"] += 1
            continue

        window = cleaned[:, start:stop].copy()
        if not np.all(np.isfinite(window)):
            dropped["empty"] += 1
            continue
        # Remove the mean of the baseline-adjacent window: motor imagery features
        # are relative power changes, so a DC offset carries no information.
        window -= window.mean(axis=1, keepdims=True)

        epoch_list.append(
            Epoch(
                subject=subject,
                run=run,
                onset=onset,
                label=label,
                data=window.astype(np.float32),
                artifact_fraction=fraction,
            )
        )

    return EpochSet(
        epochs=epoch_list,
        channel_names=kept_names,
        sample_rate=sample_rate,
        config=epoch_cfg,
        preprocessing=preprocess_cfg,
        dropped=dropped,
    )


def merge_epoch_sets(sets: Iterable[EpochSet]) -> EpochSet:
    """Concatenate epoch sets that share montage, rate and configuration."""
    sets = list(sets)
    if not sets:
        raise ValueError("no epoch sets to merge")
    first = sets[0]
    merged = EpochSet(
        epochs=[e for s in sets for e in s.epochs],
        channel_names=list(first.channel_names),
        sample_rate=first.sample_rate,
        config=first.config,
        preprocessing=first.preprocessing,
        source_file=", ".join(s.source_file for s in sets if s.source_file),
    )
    for s in sets[1:]:
        if s.channel_names != first.channel_names:
            raise ValueError(f"montage mismatch: {s.channel_names} vs {first.channel_names}")
        for k, v in s.dropped.items():
            merged.dropped[k] = merged.dropped.get(k, 0) + v
    return merged


def split_epoch_set(es: EpochSet, mask: np.ndarray) -> EpochSet:
    """Return the subset of epochs where `mask` is True."""
    return EpochSet(
        epochs=[e for e, keep in zip(es.epochs, mask) if keep],
        channel_names=es.channel_names,
        sample_rate=es.sample_rate,
        config=es.config,
        preprocessing=es.preprocessing,
        source_file=es.source_file,
        dropped=dict(es.dropped),
    )
