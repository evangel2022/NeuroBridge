"""
Replay engine: turns a real EDF recording into a timestamped feature stream.

This is the bridge between recorded data and the BrainTwin visualisation. It is
deliberately a *server-side* module (invoked by the Tauri backend, not the
browser) for three reasons:

  1. The DSP and classifier are Python/scipy; reimplementing them in JS would
     risk divergence from the validated results.
  2. Filtering a 64-channel recording is CPU work that must never run on the UI
     thread.
  3. It keeps the *exact* processing used in the reported experiments: the same
     `preprocess`, the same CSP model file.

Determinism contract
--------------------
`ReplayEngine.frame_at(sample_index)` is a pure function of
(recording, config, model, sample_index). Replaying the same file with the same
configuration produces byte-identical frames, which is what lets the UI show a
reproducible visualisation.

Frame contents
--------------
Each frame is sensor-space derived:
  * per-channel band power (µV²) in five bands,
  * a window-mean band vector used to tint the overlay,
  * classifier output (label, margin, rejected) when a model is loaded.

Nothing here performs source localisation. The overlay values are frequency
power measured at electrodes, not activity in a brain region.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Iterator

import numpy as np

from . import datasets
from .classifier import MotorImageryClassifier, bandpass_sos
from .epochs import MOTOR_CHANNELS, select_montage
from .processing import BANDS, PreprocessConfig, preprocess, welch_psd, band_powers


@dataclass
class ReplayConfig:
    """Everything that affects what a frame contains."""

    # Feature window length in seconds. 2 s is long enough for a stable 8-45 Hz
    # spectrum and short enough to feel responsive.
    window_seconds: float = 2.0
    # How often a frame is emitted during replay, in Hz.
    frame_rate: float = 20.0
    # Classifier epoch window (must match training).
    epoch_tmin: float = 0.5
    epoch_tmax: float = 3.5
    # Preprocessing must match the trained model.
    bandpass_low: float = 0.5
    bandpass_high: float = 45.0
    line_freqs: tuple[float, ...] = (50.0,)
    amplitude_threshold_uv: float = 500.0
    reference: str = "average"


@dataclass
class ChannelFeature:
    name: str
    band_uv2: dict[str, float]
    total_uv2: float
    relative: dict[str, float]


@dataclass
class ClassificationPayload:
    task: str
    label: str
    margin: float
    confidence: float
    rejected: bool
    reason: str
    probabilities: dict[str, float]
    modelVersion: str
    subject: str
    session: str
    trialOnset: float | None


@dataclass
class ReplayFrame:
    """One visualisation step. All values are sensor-space measurements."""

    # Timeline
    index: int
    timeSeconds: float
    windowStartSeconds: float
    windowEndSeconds: float
    sampleIndex: int

    # Data identity
    recordingId: str
    sourceKind: str
    provenance: dict
    sampleRate: float

    # Sensor-space features
    channels: list[ChannelFeature]
    bandMean: dict[str, float]
    peakFreq: float

    # Optional classification for the trial covering this time
    classification: ClassificationPayload | None = None

    def to_dict(self) -> dict:
        return {
            "index": self.index,
            "timeSeconds": round(self.timeSeconds, 4),
            "windowStartSeconds": round(self.windowStartSeconds, 4),
            "windowEndSeconds": round(self.windowEndSeconds, 4),
            "sampleIndex": self.sampleIndex,
            "recordingId": self.recordingId,
            "sourceKind": self.sourceKind,
            "provenance": self.provenance,
            "sampleRate": self.sampleRate,
            "channels": [
                {
                    "name": c.name,
                    "bandUv2": {k: round(v, 4) for k, v in c.band_uv2.items()},
                    "totalUv2": round(c.total_uv2, 4),
                    "relative": {k: round(v, 5) for k, v in c.relative.items()},
                }
                for c in self.channels
            ],
            "bandMean": {k: round(v, 5) for k, v in self.bandMean.items()},
            "peakFreq": round(self.peakFreq, 3),
            "classification": (
                {
                    "task": self.classification.task,
                    "label": self.classification.label,
                    "margin": round(self.classification.margin, 4),
                    "confidence": round(self.classification.confidence, 5),
                    "rejected": self.classification.rejected,
                    "reason": self.classification.reason,
                    "probabilities": {
                        k: round(v, 5) for k, v in self.classification.probabilities.items()
                    },
                    "modelVersion": self.classification.modelVersion,
                    "subject": self.classification.subject,
                    "session": self.classification.session,
                    "trialOnset": self.classification.trialOnset,
                }
                if self.classification
                else None
            ),
        }


class ReplayEngine:
    """
    Drives one recording as a deterministic stream of `ReplayFrame`s.

    Construction does all the heavy work once (load, filter, project channels),
    so per-frame cost is just a Welch PSD over a short window.
    """

    def __init__(
        self,
        subject: str,
        run: str,
        *,
        config: ReplayConfig | None = None,
        model_path: Path | None = None,
        data_root: Path | None = None,
    ):
        self.config = config or ReplayConfig()
        self.subjects = subject
        matches = datasets.list_recordings(
            root=data_root, subjects=[subject], runs=[run]
        )
        if not matches:
            raise FileNotFoundError(f"recording {subject}/{run} not found in the local mirror")
        _s, _r, path = matches[0]
        rec = datasets.load_recording(subject, run, path)
        self.recording = rec
        self.recording_id = f"{subject}{run}"

        # Filter the motor montage once; the overlay shows measured band power at
        # these electrodes.
        montage, names = select_montage(rec.data, rec.channel_names, MOTOR_CHANNELS)
        prep = PreprocessConfig(
            line_freqs=list(self.config.line_freqs),
            bandpass_low=self.config.bandpass_low,
            bandpass_high=self.config.bandpass_high,
            amplitude_threshold_uv=self.config.amplitude_threshold_uv,
            reference=self.config.reference,
        )
        t0 = time.perf_counter()
        self.filtered, self.artifacts, self.preprocess_report = preprocess(
            montage, rec.sample_rate, prep, names
        )
        self.filter_seconds = time.perf_counter() - t0
        self.channel_names = names
        self.sample_rate = rec.sample_rate

        # Classifier (optional): same model file used in the experiment.
        self.classifier: MotorImageryClassifier | None = None
        self.model_version = "none"
        self.model_path = model_path
        if model_path is not None and Path(model_path).exists():
            self.classifier = MotorImageryClassifier.load(Path(model_path))
            self.model_version = Path(model_path).stem

        # Trials: (onset, code) for labelled events, used to attach a prediction.
        self.trials = [(o, c) for o, _d, c in rec.annotations if c and c != "T0"]

        # Pre-window cache so repeated seeks are cheap and deterministic.
        self._frame_count = max(
            0,
            int((rec.duration_seconds - self.config.window_seconds) * self.config.frame_rate),
        )
        self._spectrum_cache: dict[int, np.ndarray] = {}

    # -- metadata ----------------------------------------------------------

    def metadata(self) -> dict:
        rec = self.recording
        return {
            "recordingId": self.recording_id,
            "subject": rec.subject,
            "run": rec.run,
            "sampleRate": rec.sample_rate,
            "durationSeconds": round(rec.duration_seconds, 3),
            "sourceChannels": len(rec.channel_names),
            "overlayChannels": self.channel_names,
            "annotations": len(rec.annotations),
            "trials": len(self.trials),
            "frameCount": self._frame_count,
            "frameRate": self.config.frame_rate,
            "windowSeconds": self.config.window_seconds,
            "filterSeconds": round(self.filter_seconds, 4),
            "artifactCount": len(self.artifacts),
            "preprocess": self.preprocess_report,
            "model": {
                "path": str(self.model_path) if self.model_path else None,
                "version": self.model_version,
                "loaded": self.classifier is not None,
            },
            "provenance": {
                "kind": "recorded",
                "label": f"PhysioNet eegmmidb {self.recording_id}",
                "dataset": datasets.DATASET_INFO["name"],
                "license": datasets.DATASET_INFO["license"],
                "citation": datasets.DATASET_INFO["citation"],
                "subject": rec.subject,
                "session": rec.run,
                "recordedAt": rec.start_datetime,
            },
            "mappingNote": (
                "Sensor-space band power at scalp electrodes. This is not cortical "
                "source localisation and does not indicate neural activity in a "
                "specific brain region."
            ),
        }

    # -- frames ------------------------------------------------------------

    def frame_at(self, index: int) -> ReplayFrame:
        """Pure function of (index, config, model). Deterministic."""
        index = max(0, min(index, max(0, self._frame_count - 1)))
        dt = 1.0 / self.config.frame_rate
        t = index * dt
        start = t
        end = min(t + self.config.window_seconds, self.recording.duration_seconds)
        s0 = int(round(start * self.sample_rate))
        s1 = int(round(end * self.sample_rate))
        window = self.filtered[:, s0:s1]

        freqs, psd = welch_psd(window, self.sample_rate)
        bands, total = band_powers(freqs, psd)

        channels: list[ChannelFeature] = []
        for i, name in enumerate(self.channel_names):
            band_uv2 = {k: float(bands[k][i]) for k in BANDS}
            tot = float(total[i])
            relative = {
                k: (band_uv2[k] / tot if tot > 0 else 0.0) for k in BANDS
            }
            channels.append(
                ChannelFeature(
                    name=name,
                    band_uv2={k: round(v, 4) for k, v in band_uv2.items()},
                    total_uv2=round(tot, 4),
                    relative={k: round(v, 5) for k, v in relative.items()},
                )
            )

        # Mean relative band power across overlay channels: this is what tints
        # the 3D overlay.
        band_mean = {
            k: float(np.mean([c.relative[k] for c in channels])) if channels else 0.0
            for k in BANDS
        }

        # Peak frequency inside the analysis band.
        inband = (freqs >= BANDS["delta"][0]) & (freqs < BANDS["gamma"][1])
        if inband.any():
            sub = psd[:, inband].mean(axis=0)
            peak = float(freqs[inband][int(np.argmax(sub))])
        else:
            peak = 0.0

        classification = self._classify_window(start, end)

        return ReplayFrame(
            index=index,
            timeSeconds=t,
            windowStartSeconds=start,
            windowEndSeconds=end,
            sampleIndex=s0,
            recordingId=self.recording_id,
            sourceKind="recorded",
            provenance=self.metadata_ref,
            sampleRate=self.sample_rate,
            channels=channels,
            bandMean=band_mean,
            peakFreq=peak,
            classification=classification,
            )

    @property
    def metadata_ref(self) -> dict:
        if not hasattr(self, "_metadata_cache"):
            self._metadata_cache = self.metadata()["provenance"]
        return self._metadata_cache

    def _classify_window(self, start: float, end: float) -> ClassificationPayload | None:
        """
        Classify the imagery trial whose cue falls inside the frame window.

        Only trials that overlap the window are classified, so the panel shows a
        prediction for the epoch that is actually on screen rather than a stale
        one from minutes earlier.
        """
        if self.classifier is None:
            return None
        for onset, code in self.trials:
            trial_start = onset + self.config.epoch_tmin
            trial_end = onset + self.config.epoch_tmax
            if trial_end < start or trial_start > end:
                continue
            s0 = int(round(trial_start * self.sample_rate))
            s1 = int(round(trial_end * self.sample_rate))
            if s0 < 0 or s1 > self.filtered.shape[1] or s1 - s0 < 32:
                continue
            window = self.filtered[:, s0:s1]
            window = window - window.mean(axis=1, keepdims=True)
            try:
                results = self.classifier.classify(window[np.newaxis, ...].astype(np.float32))
            except Exception:
                return None
            if not results:
                continue
            r = results[0]
            probs = {str(k): float(v) for k, v in r.probabilities.items()}
            return ClassificationPayload(
                task="left-fist vs right-fist motor imagery",
                label=r.label,
                margin=float(r.margin),
                confidence=float(r.confidence),
                rejected=r.rejected,
                reason=r.reason,
                probabilities=probs,
                modelVersion=self.model_version,
                subject=self.recording.subject,
                session=self.recording.run,
                trialOnset=float(onset),
            )
        return None

    def frame_dict(self, index: int) -> dict:
        return self.frame_at(index).to_dict()

    def frames(self, step: int = 1) -> Iterator[ReplayFrame]:
        for i in range(0, self._frame_count, max(1, step)):
            yield self.frame_at(i)
