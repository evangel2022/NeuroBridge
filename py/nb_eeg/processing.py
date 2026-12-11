"""
Signal processing and feature extraction for EEG.

Kept in Python (not TypeScript) because the milestone requires scientific
correctness over browser convenience: scipy provides battle-tested IIR/FIR
design and Welch PSD, and the processing results must be reproducible from a
script for the experiment report.

Interface: the Node side invokes this module with a JSON job on stdin and reads
a single JSON result from stdout. See `api.py`.

Everything here is deterministic: no RNG, no time-dependent behaviour.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict, field
from typing import Sequence

import numpy as np
from scipy import signal as sps

# --------------------------------------------------------------------------
# Band definitions (conventional clinical EEG bands)
# --------------------------------------------------------------------------

BANDS: dict[str, tuple[float, float]] = {
    "delta": (0.5, 4.0),
    "theta": (4.0, 8.0),
    "alpha": (8.0, 13.0),
    "beta": (13.0, 30.0),
    "gamma": (30.0, 45.0),
}


@dataclass
class PreprocessConfig:
    """Configuration for one run of the cleaning pipeline."""

    # Line-noise removal. 50 Hz is the standard in China/Europe, 60 Hz in the
    # Americas; the caller chooses. Both can be passed for stubborn datasets.
    line_freqs: list[float] = field(default_factory=lambda: [50.0])
    line_q: float = 30.0
    # Band-pass for EEG analysis. 0.5 Hz removes drift; the upper edge depends on
    # what the classifier wants (motor imagery uses up to ~40 Hz).
    bandpass_low: float = 0.5
    bandpass_high: float = 45.0
    bandpass_order: int = 4
    # Artifact detection.
    #
    # Calibrated on the real eegmmidb recordings in this project: across 6 files
    # and 1.79 M samples the 99.9th percentile of |amplitude| is ~310 uV and the
    # maximum is ~540 uV. A 150 uV cut flagged 1.7% of all samples (mostly normal
    # high-amplitude activity, not artifacts), while 500 uV flags 0.0005% and
    # leaves normal EEG untouched. Thresholds are per-montage montage amplitudes
    # before band-pass filtering, so blinks still register.
    amplitude_threshold_uv: float = 500.0
    flatline_std_uv: float = 1e-6
    flatline_window_s: float = 1.0
    # Reference: "none", "average", "channel:<name>"
    reference: str = "none"


def _validate_config(cfg: PreprocessConfig, fs: float) -> None:
    nyquist = fs / 2.0
    if cfg.bandpass_low <= 0:
        raise ValueError("bandpass_low must be > 0")
    if cfg.bandpass_high >= nyquist:
        raise ValueError(
            f"bandpass_high ({cfg.bandpass_high} Hz) must be below Nyquist ({nyquist} Hz)"
        )
    if cfg.bandpass_low >= cfg.bandpass_high:
        raise ValueError("bandpass_low must be below bandpass_high")
    for f in cfg.line_freqs:
        if f <= 0 or f >= nyquist:
            raise ValueError(f"line frequency {f} Hz is outside (0, {nyquist})")


# --------------------------------------------------------------------------
# Filtering
# --------------------------------------------------------------------------


def apply_reference(data: np.ndarray, reference: str, channel_names: Sequence[str]) -> np.ndarray:
    """Re-reference channels. `data` is (n_channels, n_samples), µV."""
    if reference in ("", "none", None):
        return data
    if reference == "average":
        common = data.mean(axis=0, keepdims=True)
        return data - common
    if reference.startswith("channel:"):
        target = reference.split(":", 1)[1].strip().upper()
        names = [n.upper() for n in channel_names]
        if target not in names:
            raise ValueError(f"reference channel {target} not found")
        idx = names.index(target)
        return data - data[idx : idx + 1, :]
    raise ValueError(f"unknown reference mode: {reference}")


def bandpass_filter(
    data: np.ndarray, fs: float, low: float, high: float, order: int
) -> np.ndarray:
    """
    Zero-phase Butterworth band-pass, applied as forward-backward filtering.

    `sosfiltfilt` is used for numerical stability with higher orders. The
    zero-phase property matters because a phase-shifted signal would corrupt
    lateralisation features used by the motor-imagery classifier.
    """
    sos = sps.butter(order, [low, high], btype="bandpass", fs=fs, output="sos")
    # Pad enough samples for the filter's transient to settle outside the signal.
    padlen = min(data.shape[1] - 1, int(3 * (data.shape[1] / fs)) + 3 * order * 4 + 1)
    if padlen < 1:
        return data.copy()
    return sps.sosfiltfilt(sos, data, axis=1, padlen=padlen)


def notch_filter(data: np.ndarray, fs: float, freqs: Sequence[float], q: float) -> np.ndarray:
    """Zero-phase IIR notch at each mains frequency."""
    out = data
    for f in freqs:
        b, a = sps.iirnotch(f, q, fs)
        out = sps.filtfilt(b, a, out, axis=1)
    return out


def highpass_only(data: np.ndarray, fs: float, low: float, order: int = 4) -> np.ndarray:
    sos = sps.butter(order, low, btype="highpass", fs=fs, output="sos")
    return sps.sosfiltfilt(sos, data, axis=1)


# --------------------------------------------------------------------------
# Artifact detection
# --------------------------------------------------------------------------


@dataclass
class ArtifactWindow:
    channel: int
    start_sample: int
    end_sample: int
    kind: str
    detail: str
    peak_uv: float


def detect_artifacts(
    raw: np.ndarray, fs: float, cfg: PreprocessConfig
) -> list[ArtifactWindow]:
    """
    Flag amplitude transients and flat-line segments on the *raw* signal.

    Detection runs before filtering so that a large blink is still visible as a
    large excursion. Each violation becomes a sample range that downstream
    epoching uses to drop contaminated trials.
    """
    found: list[ArtifactWindow] = []
    n_channels, n_samples = raw.shape
    win = max(1, int(cfg.flatline_window_s * fs))

    for ch in range(n_channels):
        trace = raw[ch]
        finite = np.isfinite(trace)
        if not finite.all():
            bad = np.where(~finite)[0]
            found.append(
                ArtifactWindow(ch, int(bad[0]), int(bad[-1]) + 1, "nonfinite", "NaN/Inf samples", 0.0)
            )
        clean = np.where(finite, trace, 0.0)

        # Amplitude threshold, expanded to cover the excursion.
        over = np.abs(clean) > cfg.amplitude_threshold_uv
        if over.any():
            idx = np.where(over)[0]
            # Group consecutive samples into runs.
            breaks = np.where(np.diff(idx) > 1)[0]
            starts = np.concatenate(([0], breaks + 1))
            ends = np.concatenate((breaks, [idx.size - 1]))
            for s, e in zip(starts, ends):
                a = int(idx[s])
                b = int(idx[e]) + 1
                found.append(
                    ArtifactWindow(
                        ch,
                        a,
                        b,
                        "amplitude",
                        f"peak {float(np.max(np.abs(clean[a:b]))):.1f} µV",
                        float(np.max(np.abs(clean[a:b]))),
                    )
                )

        # Flat line: rolling standard deviation collapses.
        if n_samples >= win:
            pad = np.pad(clean, (0, win - (n_samples % win) if n_samples % win else 0), mode="edge")
            reshaped = pad.reshape(-1, win)
            stds = reshaped.std(axis=1)
            flat_blocks = np.where(stds < cfg.flatline_std_uv)[0]
            for blk in flat_blocks:
                found.append(
                    ArtifactWindow(
                        ch,
                        int(blk * win),
                        int(min((blk + 1) * win, n_samples)),
                        "flatline",
                        f"std {float(stds[blk]):.2e} µV",
                        0.0,
                    )
                )
    return found


# --------------------------------------------------------------------------
# Spectral analysis
# --------------------------------------------------------------------------


@dataclass
class SpectralResult:
    channel: int
    freqs: list[float]
    psd: list[float]
    band_power_uv2: dict[str, float]
    band_relative: dict[str, float]
    peak_freq: float
    peak_power: float
    total_power: float


def welch_psd(
    data: np.ndarray, fs: float, nperseg: int | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Welch PSD in µV²/Hz for a (n_channels, n_samples) array."""
    n_samples = data.shape[1]
    if nperseg is None:
        # ~2 s segments, capped at the signal length, forced to a power of two
        # for stable bin edges.
        nperseg = int(min(2 ** np.floor(np.log2(max(64, 2 * fs))), n_samples))
    nperseg = max(64, min(int(nperseg), n_samples))
    freqs, psd = sps.welch(data, fs=fs, nperseg=nperseg, axis=1, detrend="constant")
    return freqs, psd


def band_powers(freqs: np.ndarray, psd: np.ndarray) -> tuple[dict[str, np.ndarray], np.ndarray]:
    """Integrate the PSD over each band, per channel. Returns (bands, total)."""
    df = float(freqs[1] - freqs[0]) if len(freqs) > 1 else 1.0
    out: dict[str, np.ndarray] = {}
    for name, (lo, hi) in BANDS.items():
        mask = (freqs >= lo) & (freqs < hi)
        out[name] = psd[:, mask].sum(axis=1) * df if mask.any() else np.zeros(psd.shape[0])
    inband = (freqs >= BANDS["delta"][0]) & (freqs < BANDS["gamma"][1])
    total = psd[:, inband].sum(axis=1) * df
    return out, total


def spectral_features(data: np.ndarray, fs: float) -> list[SpectralResult]:
    freqs, psd = welch_psd(data, fs)
    bands, total = band_powers(freqs, psd)
    results: list[SpectralResult] = []
    for ch in range(data.shape[0]):
        rel = {}
        for name in BANDS:
            rel[name] = float(bands[name][ch] / total[ch]) if total[ch] > 0 else 0.0
        # Peak within the analysed range.
        inband = (freqs >= BANDS["delta"][0]) & (freqs < BANDS["gamma"][1])
        if inband.any():
            sub = psd[ch][inband]
            sub_f = freqs[inband]
            k = int(np.argmax(sub))
            peak_freq, peak_power = float(sub_f[k]), float(sub[k])
        else:
            peak_freq, peak_power = 0.0, 0.0
        results.append(
            SpectralResult(
                channel=ch,
                freqs=freqs.tolist(),
                psd=psd[ch].tolist(),
                band_power_uv2={k: float(v[ch]) for k, v in bands.items()},
                band_relative=rel,
                peak_freq=peak_freq,
                peak_power=peak_power,
                total_power=float(total[ch]),
            )
        )
    return results


# --------------------------------------------------------------------------
# Time-domain features
# --------------------------------------------------------------------------


@dataclass
class TimeFeatures:
    channel: int
    mean: float
    std: float
    rms: float
    peak_abs: float
    skewness: float
    kurtosis: float
    zero_crossings: int
    hjorth_activity: float
    hjorth_mobility: float
    hjorth_complexity: float


def time_features(data: np.ndarray) -> list[TimeFeatures]:
    out: list[TimeFeatures] = []
    for ch in range(data.shape[0]):
        x = data[ch]
        n = x.size
        mean = float(np.mean(x))
        std = float(np.std(x))
        rms = float(np.sqrt(np.mean(x**2))) if n else 0.0
        peak = float(np.max(np.abs(x))) if n else 0.0
        # Moment-based shape statistics (0 when the signal is flat).
        if std > 0:
            z = (x - mean) / std
            skew = float(np.mean(z**3))
            kurt = float(np.mean(z**4) - 3.0)
        else:
            skew, kurt = 0.0, 0.0
        crossings = int(np.sum(np.diff(np.signbit(x))))
        # Hjorth parameters: activity = variance, mobility = sqrt(var(dx)/var(x)),
        # complexity = mobility(dx) / mobility(x).
        d1 = np.diff(x)
        activity = float(np.var(x))
        var_d1 = float(np.var(d1)) if d1.size else 0.0
        mobility = float(np.sqrt(var_d1 / activity)) if activity > 0 else 0.0
        if d1.size:
            d2 = np.diff(d1)
            var_d2 = float(np.var(d2))
            mob_d1 = float(np.sqrt(var_d2 / var_d1)) if var_d1 > 0 else 0.0
            complexity = float(mob_d1 / mobility) if mobility > 0 else 0.0
        else:
            complexity = 0.0
        out.append(
            TimeFeatures(
                channel=ch,
                mean=mean,
                std=std,
                rms=rms,
                peak_abs=peak,
                skewness=skew,
                kurtosis=kurt,
                zero_crossings=crossings,
                hjorth_activity=activity,
                hjorth_mobility=mobility,
                hjorth_complexity=complexity,
            )
        )
    return out


# --------------------------------------------------------------------------
# Data quality
# --------------------------------------------------------------------------


def data_quality(raw: np.ndarray, fs: float) -> dict:
    """Summary statistics used to reject bad channels and describe the data."""
    n_channels, n_samples = raw.shape
    per_channel = []
    for ch in range(n_channels):
        x = raw[ch]
        finite = np.isfinite(x)
        n_nonfinite = int((~finite).sum())
        clean = x[finite]
        per_channel.append(
            {
                "channel": ch,
                "nonfiniteSamples": n_nonfinite,
                "std": float(np.std(clean)) if clean.size else 0.0,
                "peakAbs": float(np.max(np.abs(clean))) if clean.size else 0.0,
                "flat": bool(clean.size == 0 or np.std(clean) < 1e-9),
            }
        )
    return {
        "channels": n_channels,
        "samples": n_samples,
        "durationSeconds": n_samples / fs if fs > 0 else 0.0,
        "perChannel": per_channel,
    }


# --------------------------------------------------------------------------
# Full pipeline
# --------------------------------------------------------------------------


def preprocess(
    raw: np.ndarray, fs: float, cfg: PreprocessConfig, channel_names: Sequence[str]
) -> tuple[np.ndarray, list[ArtifactWindow], dict]:
    """
    Run the cleaning pipeline.

    Returns (cleaned, artifacts, report). `raw` must be (n_channels, n_samples)
    in microvolts. The returned array never aliases the input.
    """
    _validate_config(cfg, fs)
    data = np.array(raw, dtype=np.float64, copy=True)

    # Detect artifacts on the RAW signal first, so that
    #   * non-finite runs are recorded as artifacts before being repaired,
    #   * amplitude excursions are seen at their original scale.
    # Interpolation must then happen before filtering, otherwise a single NaN
    # poisons the whole recording through the IIR filter.
    artifacts = detect_artifacts(data, fs, cfg)

    nonfinite_total = 0
    for ch in range(data.shape[0]):
        trace = data[ch]
        bad = ~np.isfinite(trace)
        if bad.any():
            nonfinite_total += int(bad.sum())
            good = np.where(~bad)[0]
            if good.size >= 2:
                trace[bad] = np.interp(np.where(bad)[0], good, trace[good])
            elif good.size == 1:
                trace[bad] = trace[good[0]]
            else:
                trace[:] = 0.0

    referenced = apply_reference(data, cfg.reference, channel_names)
    # Notch before band-pass: removes mains without interacting with the passband edges.
    denoised = notch_filter(referenced, fs, cfg.line_freqs, cfg.line_q)
    filtered = bandpass_filter(
        denoised, fs, cfg.bandpass_low, cfg.bandpass_high, cfg.bandpass_order
    )

    report = {
        "nonfiniteInterpolated": nonfinite_total,
        "artifactCount": len(artifacts),
        "artifactKinds": sorted({a.kind for a in artifacts}),
        "config": asdict(cfg),
        "filterDescription": (
            f"notch {cfg.line_freqs} Hz (Q={cfg.line_q}), "
            f"Butterworth {cfg.bandpass_order}th-order band-pass "
            f"{cfg.bandpass_low}-{cfg.bandpass_high} Hz, zero-phase"
        ),
        "reference": cfg.reference,
    }
    return filtered, artifacts, report


def artifact_mask(artifacts: Sequence[ArtifactWindow], n_samples: int) -> np.ndarray:
    """Boolean mask, True where at least one channel is contaminated."""
    mask = np.zeros(n_samples, dtype=bool)
    for a in artifacts:
        lo = max(0, a.start_sample)
        hi = min(n_samples, a.end_sample)
        if hi > lo:
            mask[lo:hi] = True
    return mask
