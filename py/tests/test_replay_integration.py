"""
Regression tests for NB-002-D: real EEG → BrainTwin integration.

Covers the required cases:
  1. real EDF replay
  2. eight-channel signal display (overlay channel projection)
  3. five-band variation
  4. overlay update (frame-to-frame change)
  5. classification result display payload
  6. rejection state display payload
  7. pause / resume semantics (frame determinism after seek)
  8. stop / replay-from-start determinism
  9. abnormal channel handling
 10. timestamp synchronisation
(sustained 30-minute stability is exercised by scripts/stability-test.py)
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nb_eeg import datasets, replay as replay_module  # noqa: E402
from nb_eeg.processing import detect_artifacts, PreprocessConfig  # noqa: E402
from nb_eeg.replay import ReplayConfig, ReplayEngine  # noqa: E402

MODEL = Path(__file__).resolve().parents[2] / "data" / "models" / "S004_motor-imagery-v1.npz"


def _has_recording() -> bool:
    return len(datasets.list_recordings()) > 0


needs_data = pytest.mark.skipif(not _has_recording(), reason="no eegmmidb files downloaded")


@pytest.fixture(scope="module")
def engine():
    if not _has_recording():
        pytest.skip("no recordings")
    model = MODEL if MODEL.exists() else None
    return ReplayEngine("S004", "R03", model_path=model)


# 1. real EDF replay ---------------------------------------------------------


@needs_data
class TestRealReplay:
    def test_opens_a_real_recording(self, engine):
        meta = engine.metadata()
        assert meta["recordingId"] == "S004R03"
        assert meta["sampleRate"] == 160.0
        assert meta["durationSeconds"] > 60
        assert meta["sourceChannels"] == 64
        assert meta["annotations"] > 0
        assert meta["trials"] > 0

    def test_provenance_states_it_is_recorded(self, engine):
        prov = engine.metadata()["provenance"]
        assert prov["kind"] == "recorded"
        assert "PhysioNet" in prov["dataset"]
        assert "ODC-By" in prov["license"]
        assert prov["citation"]

    def test_mapping_note_disclaims_source_localisation(self, engine):
        note = engine.metadata()["mappingNote"].lower()
        assert "not cortical source localisation" in note
        assert "sensor-space" in note


# 2. channel display --------------------------------------------------------


@needs_data
class TestChannelDisplay:
    def test_overlay_uses_the_motor_montage(self, engine):
        names = engine.metadata()["overlayChannels"]
        assert len(names) == 15
        for required in ("C3", "C4", "CZ", "FC3", "FC4"):
            assert required in names

    def test_frame_reports_every_channel(self, engine):
        frame = engine.frame_dict(20)
        assert len(frame["channels"]) == 15
        for channel in frame["channels"]:
            assert set(channel["bandUv2"]) == {"delta", "theta", "alpha", "beta", "gamma"}
            assert channel["totalUv2"] >= 0
            assert sum(channel["relative"].values()) == pytest.approx(1.0, abs=0.02)


# 3. five bands -------------------------------------------------------------


@needs_data
class TestFiveBands:
    def test_all_bands_non_negative_and_present(self, engine):
        frame = engine.frame_dict(30)
        assert set(frame["bandMean"]) == {"delta", "theta", "alpha", "beta", "gamma"}
        for value in frame["bandMean"].values():
            assert 0.0 <= value <= 1.0

    def test_band_power_changes_over_time(self, engine):
        a = engine.frame_dict(10)["bandMean"]
        b = engine.frame_dict(200)["bandMean"]
        assert any(abs(a[k] - b[k]) > 1e-6 for k in a), "band power must vary across the recording"


# 4. overlay update ---------------------------------------------------------


@needs_data
class TestOverlayUpdate:
    def test_frames_differ_across_time(self, engine):
        a = engine.frame_dict(40)
        b = engine.frame_dict(41)
        assert a != b, "consecutive frames must differ so the overlay can animate"

    def test_peak_frequency_is_physiological(self, engine):
        for index in (5, 100, 500):
            peak = engine.frame_dict(index)["peakFreq"]
            assert 0.0 < peak <= 45.0


# 5/6. classification + rejection ------------------------------------------


@needs_data
@pytest.mark.skipif(not MODEL.exists(), reason="no trained model")
class TestClassificationDisplay:
    def test_trials_produce_predictions(self, engine):
        preds = []
        for onset, _code in engine.trials[:6]:
            frame = engine.frame_dict(int((onset + 1.0) * engine.config.frame_rate))
            if frame["classification"]:
                preds.append(frame["classification"])
        assert preds, "at least some trials must be classified"

    def test_payload_has_every_field_the_ui_shows(self, engine):
        for onset, _code in engine.trials[:4]:
            frame = engine.frame_dict(int((onset + 1.0) * engine.config.frame_rate))
            c = frame["classification"]
            if not c:
                continue
            for key in (
                "task", "label", "margin", "confidence", "rejected",
                "reason", "probabilities", "modelVersion", "subject", "session",
            ):
                assert key in c
            assert c["label"] in ("left_fist", "right_fist")
            assert c["margin"] >= 0
            assert c["subject"] == "S004"
            return
        pytest.skip("no classification in the sampled trials")

    def test_rejected_trials_carry_a_reason(self):
        """A rejected prediction must explain itself; never a silent label."""
        from nb_eeg.classifier import CspConfig, MotorImageryClassifier

        rng = np.random.RandomState(5)
        X = rng.randn(60, 4, 320)
        y = np.array(["left_fist"] * 30 + ["right_fist"] * 30)
        clf = MotorImageryClassifier(
            csp=CspConfig(n_csp_components=1), sample_rate=160.0, reject_below=50.0
        )
        clf.fit(X, y)
        results = clf.classify(X)
        rejected = [r for r in results if r.rejected]
        assert rejected, "a huge margin threshold must reject trials"
        for r in rejected:
            assert r.reason and "margin" in r.reason


# 7/8. transport determinism ------------------------------------------------


@needs_data
class TestTransportDeterminism:
    def test_seek_is_deterministic(self, engine):
        """Pause/resume and seeking must reproduce identical frames."""
        first = engine.frame_dict(120)
        _ = engine.frame_dict(400)  # move the clock elsewhere
        again = engine.frame_dict(120)
        assert first == again

    def test_replay_from_start_is_reproducible(self, engine):
        start = engine.frame_dict(0)
        for i in range(0, 300, 25):
            engine.frame_dict(i)
        assert engine.frame_dict(0) == start

    def test_every_frame_index_is_valid(self, engine):
        for index in (0, 1, engine._frame_count // 2, engine._frame_count - 1):
            frame = engine.frame_dict(index)
            assert frame["index"] == max(0, min(index, engine._frame_count - 1))


# 9. abnormal channels ------------------------------------------------------


class TestAbnormalChannels:
    def test_flat_channel_is_flagged(self):
        fs = 160.0
        data = np.random.RandomState(0).randn(2, 1600) * 10
        data[1, :] = 0.0
        found = detect_artifacts(data, fs, PreprocessConfig())
        assert any(a.kind == "flatline" and a.channel == 1 for a in found)

    def test_nan_channel_is_flagged_and_interpolated(self):
        from nb_eeg.processing import preprocess

        fs = 160.0
        data = np.random.RandomState(1).randn(1, 1600) * 10
        data[0, 100:110] = np.nan
        cleaned, artifacts, report = preprocess(data, fs, PreprocessConfig(), ["C3"])
        assert np.all(np.isfinite(cleaned)), "NaNs must be interpolated away"
        assert report["nonfiniteInterpolated"] == 10
        assert any(a.kind == "nonfinite" for a in artifacts)

    def test_missing_reading_raises_a_clear_error(self):
        with pytest.raises(FileNotFoundError):
            ReplayEngine("S999", "R03")


# 10. timestamp synchronisation --------------------------------------------


@needs_data
class TestTimestampSync:
    def test_frame_time_matches_sample_index(self, engine):
        for index in (0, 7, 250, 1000):
            frame = engine.frame_dict(index)
            expected = index / engine.config.frame_rate
            assert frame["timeSeconds"] == pytest.approx(expected, abs=1e-6)
            assert frame["sampleIndex"] == pytest.approx(
                frame["windowStartSeconds"] * engine.sample_rate, abs=1
            )

    def test_window_is_ordered_and_inside_the_recording(self, engine):
        frame = engine.frame_dict(engine._frame_count - 1)
        assert frame["windowStartSeconds"] < frame["windowEndSeconds"]
        assert frame["windowEndSeconds"] <= engine.recording.duration_seconds + 1e-6

    def test_relative_wallclock_advances_linearly(self, engine):
        a = engine.frame_dict(10)
        b = engine.frame_dict(110)
        assert b["timeSeconds"] - a["timeSeconds"] == pytest.approx(5.0, abs=1e-6)


# performance characteristics ----------------------------------------------


@needs_data
class TestPerformance:
    def test_frame_generation_is_fast_enough_for_realtime(self, engine):
        import time

        t0 = time.perf_counter()
        n = 100
        for i in range(n):
            engine.frame_dict(i)
        per_frame_ms = (time.perf_counter() - t0) * 1000 / n
        # The UI budget is 150 ms end to end; the sidecar must be far below it.
        assert per_frame_ms < 50, f"per-frame cost {per_frame_ms:.1f} ms is too high"
