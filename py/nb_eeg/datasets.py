"""
Dataset loading from the local PhysioNet eegmmidb mirror.

Reads EDF+ files with pyedflib and returns raw channel arrays plus annotations,
so the Python pipeline can be exercised and validated independently of the
browser renderer. The TypeScript EDF reader remains the one used by the app; the
two are cross-checked by `scripts/verify-edf-parser` and by the vitest suite.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import numpy as np
import pyedflib

DATA_ROOT = Path(__file__).resolve().parents[2] / "data" / "eegmmidb"

DATASET_INFO = {
    "name": "PhysioNet EEG Motor Movement/Imagery Dataset",
    "version": "1.0.0",
    "doi": "10.13026/C28G6P",
    "citation": (
        "Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0). "
        "PhysioNet. RRID:SCR_007345."
    ),
    "license": "Open Data Commons Attribution License v1.0 (ODC-By 1.0)",
    "license_url": "https://opendatacommons.org/licenses/by/1-0/",
    "sample_rate": 160,
    "channels": 64,
}


@dataclass
class RawRecording:
    """One EDF file, unprocessed."""

    subject: str
    run: str
    path: Path
    sample_rate: float
    channel_names: list[str]
    data: np.ndarray  # (n_channels, n_samples) microvolts
    annotations: list[tuple[float, float, str]]  # (onset, duration, code)
    start_datetime: str

    @property
    def duration_seconds(self) -> float:
        return self.data.shape[1] / self.sample_rate if self.sample_rate else 0.0


def normalise_label(label: str) -> str:
    """'Fc5.' -> 'FC5'. eegmmidb pads short names with dots."""
    return label.strip().rstrip(".").upper()


def list_recordings(
    root: Path | None = None, subjects: Iterable[str] | None = None, runs: Iterable[str] | None = None
) -> list[tuple[str, str, Path]]:
    """Enumerate (subject, run, path) triples from the local mirror."""
    root = root or DATA_ROOT
    found: list[tuple[str, str, Path]] = []
    if not root.exists():
        return found
    subject_filter = set(subjects) if subjects else None
    run_filter = set(runs) if runs else None
    for path in sorted(root.glob("S*/*.edf")):
        m = re.match(r"^(S\d{3})(R\d{2,3})$", path.stem)
        if not m:
            continue
        subject, run = m.group(1), m.group(2)
        if subject_filter and subject not in subject_filter:
            continue
        if run_filter and run not in run_filter:
            continue
        found.append((subject, run, path))
    return found


def load_recording(subject: str, run: str, path: Path) -> RawRecording:
    """Read one EDF+ file into channel-major microvolts plus annotations."""
    with pyedflib.EdfReader(str(path)) as reader:
        n_signals = reader.signals_in_file
        labels = reader.getSignalLabels()
        sample_rate = float(reader.getSampleFrequencies()[0])

        # pyedflib hides the annotation channel from signals_in_file, so every
        # remaining signal is physiological and can be read as an ordinary one.
        data = np.vstack([reader.readSignal(i).astype(np.float64) for i in range(n_signals)])
        onsets, _durations, texts = reader.readAnnotations()
        annotations = [
            (float(o), float(d), str(t))
            for o, d, t in zip(onsets, _durations, texts)
        ]
        start = reader.getStartdatetime().isoformat()

    return RawRecording(
        subject=subject,
        run=run,
        path=path,
        sample_rate=sample_rate,
        channel_names=[normalise_label(l) for l in labels],
        data=data,
        annotations=annotations,
        start_datetime=start,
    )


def dataset_manifest(root: Path | None = None) -> dict:
    """Read the fetch manifest (hashes, licence) written by fetch_eegmmidb.py."""
    root = root or DATA_ROOT
    manifest_path = root / "manifest.json"
    if manifest_path.exists():
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    return {}


def describe_availability(root: Path | None = None) -> dict:
    """Summary of what is on disk, used in the experiment report."""
    triples = list_recordings(root)
    subjects = sorted({s for s, _, _ in triples})
    runs = sorted({r for _, r, _ in triples})
    total_bytes = sum(p.stat().st_size for _, _, p in triples)
    return {
        "files": len(triples),
        "subjects": subjects,
        "runs": runs,
        "totalBytes": total_bytes,
        "dataset": DATASET_INFO,
    }
