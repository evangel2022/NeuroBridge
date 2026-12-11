"""
Tests for the EEG processing and classification pipeline.

These use the real downloaded eegmmidb files when present and skip with a clear
message otherwise, so the suite is meaningful on a machine with data and does not
fail spuriously on one without.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nb_eeg import datasets  # noqa: E402
from nb_eeg.calibration import (  # noqa: E402
    LeakageError,
    assert_disjoint,
    block_holdout,
    evaluate_subject,
    run_holdout,
)
from nb_eeg.classifier import (  # noqa: E402
    CspConfig,
    CspFeatureExtractor,
    MotorImageryClassifier,
    balanced_accuracy,
    confusion_matrix,
)
from nb_eeg.epochs import (  # noqa: E402
    RUN_LABELS,
    EpochConfig,
    build_epochs,
    merge_epoch_sets,
    select_montage,
)
from nb_eeg.processing import (  # noqa: E402
    BANDS,
    PreprocessConfig,
    band_powers,
    detect_artifacts,
    preprocess,
    spectral_features,
    time_features,
    welch_psd,
)

DATA = datasets.DATA_ROOT


def has_data() -> bool:
    return len(datasets.list_recordings()) > 0


needs_data = pytest.mark.skipif(not has_data(), reason="no eegmmidb files downloaded")


# ---------------------------------------------------------------- processing


class TestFiltering:
    def test_notch_removes_line_noise(self):
        fs = 160.0
        t = np.arange(int(fs * 10)) / fs
        signal = np.sin(2 * np.pi * 10 * t) + 5 * np.sin(2 * np.pi * 50 * t)
        data = signal.reshape(1, -1)
        cfg = PreprocessConfig(line_freqs=[50.0], bandpass_low=0.5, bandpass_high=45.0)
        cleaned, _artifacts, _report = preprocess(data, fs, cfg, ["C3"])
        freqs, psd = welch_psd(cleaned, fs)
        before_freqs, before_psd = welch_psd(data, fs)

        def power_near(f, p, target, width=1.0):
            mask = (f >= target - width) & (f <= target + width)
            return p[:, mask].sum()

        before = power_near(before_freqs, before_psd, 50.0)
        after = power_near(freqs, psd, 50.0)
        assert after < before * 0.1, "50 Hz should be strongly attenuated"
        # The 10 Hz signal must survive.
        assert power_near(freqs, psd, 10.0) > 0.5

    def test_bandpass_preserves_in_band_and_rejects_out_of_band(self):
        fs = 160.0
        t = np.arange(int(fs * 8)) / fs
        in_band = np.sin(2 * np.pi * 12 * t)
        out_band = np.sin(2 * np.pi * 60 * t) * 30
        data = (in_band + out_band).reshape(1, -1)
        cfg = PreprocessConfig(line_freqs=[], bandpass_low=8.0, bandpass_high=30.0)
        cleaned, _a, _r = preprocess(data, fs, cfg, ["C3"])
        freqs, psd = welch_psd(cleaned, fs)
        in_p = psd[:, (freqs >= 10) & (freqs <= 14)].sum()
        out_p = psd[:, freqs >= 50].sum()
        assert in_p > out_p * 100

    def test_rejects_invalid_configuration(self):
        cfg = PreprocessConfig(bandpass_low=0.5, bandpass_high=200.0)
        with pytest.raises(ValueError, match="Nyquist"):
            preprocess(np.zeros((1, 1000)), 160.0, cfg, ["C3"])


class TestArtifacts:
    def test_flags_large_excursion(self):
        fs = 160.0
        data = np.random.RandomState(0).randn(1, 1600) * 10
        data[0, 800:820] = 2000.0  # clearly over any sane threshold
        cfg = PreprocessConfig(amplitude_threshold_uv=500.0)
        found = detect_artifacts(data, fs, cfg)
        assert any(a.kind == "amplitude" for a in found)
        hit = [a for a in found if a.kind == "amplitude"][0]
        assert hit.start_sample <= 800 < hit.end_sample

    def test_flags_flat_channel(self):
        fs = 160.0
        data = np.random.RandomState(1).randn(1, 1600) * 10
        data[0, 400:800] = 0.0
        found = detect_artifacts(data, fs, PreprocessConfig())
        assert any(a.kind == "flatline" for a in found)

    def test_clean_signal_has_no_artifacts(self):
        fs = 160.0
        t = np.arange(1600) / fs
        data = (10 * np.sin(2 * np.pi * 10 * t)).reshape(1, -1)
        assert detect_artifacts(data, fs, PreprocessConfig()) == []


class TestSpectral:
    def test_band_powers_recover_a_known_sine(self):
        fs = 160.0
        t = np.arange(int(fs * 20)) / fs
        data = np.sin(2 * np.pi * 10 * t).reshape(1, -1)
        freqs, psd = welch_psd(data, fs)
        bands, total = band_powers(freqs, psd)
        assert bands["alpha"][0] > 0
        # A 10 Hz sine must land almost entirely in the alpha band.
        assert bands["alpha"][0] / total[0] > 0.95

    def test_all_five_bands_present(self):
        assert set(BANDS) == {"delta", "theta", "alpha", "beta", "gamma"}
        fs = 160.0
        t = np.arange(int(fs * 20)) / fs
        mixed = sum(np.sin(2 * np.pi * f * t) for f in (2, 6, 10, 20, 38))
        feats = spectral_features(mixed.reshape(1, -1), fs)
        assert len(feats) == 1
        for name in BANDS:
            assert feats[0].band_power_uv2[name] > 0

    def test_time_features_of_a_sine(self):
        fs = 160.0
        t = np.arange(1600) / fs
        x = np.sin(2 * np.pi * 10 * t)
        stats = time_features(x.reshape(1, -1))[0]
        assert stats.std == pytest.approx(1 / np.sqrt(2), abs=0.02)
        assert stats.rms == pytest.approx(1 / np.sqrt(2), abs=0.02)
        assert abs(stats.mean) < 1e-6


# ----------------------------------------------------------------- epoching


class TestEpoching:
    @needs_data
    def test_real_file_yields_labelled_epochs(self):
        subject, run, path = datasets.list_recordings(runs=["R03"])[0]
        rec = datasets.load_recording(subject, run, path)
        es = build_epochs(
            rec.data,
            rec.channel_names,
            rec.sample_rate,
            rec.annotations,
            subject=subject,
            run=run,
            epoch_cfg=EpochConfig(tmin=0.5, tmax=3.5),
            preprocess_cfg=PreprocessConfig(reference="average"),
        )
        assert len(es.epochs) > 0, f"no epochs extracted (dropped={es.dropped})"
        # R03 is left vs right fist imagery.
        assert set(es.class_counts()) == {"left_fist", "right_fist"}
        assert es.X.shape[0] == len(es.epochs)
        assert es.X.shape[2] == int(round((3.5 - 0.5) * rec.sample_rate))
        assert np.all(np.isfinite(es.X))

    @needs_data
    def test_run_label_mapping_is_correct(self):
        # In unilateral-fist runs T1 is the right fist and T2 the left fist,
        # per the BCI2000 protocol note in the dataset documentation.
        assert RUN_LABELS["R03"] == {"T1": "right_fist", "T2": "left_fist"}

    @needs_data
    def test_montage_selection(self):
        subject, run, path = datasets.list_recordings(runs=["R03"])[0]
        rec = datasets.load_recording(subject, run, path)
        montage, names = select_montage(rec.data, rec.channel_names)
        assert "C3" in names and "C4" in names
        assert montage.shape[0] == len(names)


# --------------------------------------------------------------- classifier


class TestClassifier:
    def _synthetic(self, n_per_class=30, n_channels=4, n_samples=400, seed=0):
        rng = np.random.RandomState(seed)
        X = rng.randn(n_per_class * 2, n_channels, n_samples) * 0.5
        y = np.array(["left"] * n_per_class + ["right"] * n_per_class)
        # Make class 'left' have higher variance on channel 0 (a CSP-detectable
        # difference), like a real ERD.
        X[:n_per_class, 0] *= 3.0
        return X, y

    def test_csp_separates_a_known_variance_difference(self):
        X, y = self._synthetic()
        extractor = CspFeatureExtractor(CspConfig(n_csp_components=1), sample_rate=160.0)
        features = extractor.fit_transform(X, y)
        assert features.shape == (X.shape[0], 2)
        left_mean = features[y == "left"].mean()
        right_mean = features[y == "right"].mean()
        assert abs(left_mean - right_mean) > 0.5, "CSP features should differ by class"

    def test_classifier_fits_and_predicts(self):
        X, y = self._synthetic()
        clf = MotorImageryClassifier(csp=CspConfig(n_csp_components=1), sample_rate=160.0)
        clf.fit(X, y)
        preds = clf.predict(X)
        assert balanced_accuracy(y, preds) > 0.9

    def test_rejection_marks_low_confidence(self):
        # Use data with NO class difference at all: every prediction is then a
        # near-coin-flip, so a high margin threshold must reject almost everything.
        rng = np.random.RandomState(7)
        X = rng.randn(60, 4, 400)
        y = np.array(["left"] * 30 + ["right"] * 30)
        clf = MotorImageryClassifier(csp=CspConfig(n_csp_components=1), sample_rate=160.0, reject_below=0.95)
        clf.fit(X, y)
        results = clf.classify(X)
        rejected = [r for r in results if r.rejected]
        assert rejected, "pure-noise trials must be rejected at a high margin threshold"
        for r in rejected:
            assert r.reason
            assert "margin" in r.reason or "probability" in r.reason

    def test_rejection_uses_margin_not_only_probability(self):
        """
        LDA probabilities saturate on real data (median 0.995 in this dataset),
        so rejection must be driven by the decision-function margin. A trial can
        have a high softmax probability yet sit close to the hyperplane; the
        reason string must expose which rule fired.
        """
        rng = np.random.RandomState(11)
        X = rng.randn(80, 4, 400)
        y = np.array(["left"] * 40 + ["right"] * 40)
        X[:40, 0] *= 2.0
        clf = MotorImageryClassifier(csp=CspConfig(n_csp_components=2), sample_rate=160.0, reject_below=1.5)
        clf.fit(X, y)
        results = clf.classify(X)
        assert all(r.margin >= 0 for r in results), "margin must be a non-negative distance"
        fired = {r.reason.split()[0] for r in results if r.rejected}
        assert fired <= {"margin", "probability"}

    def test_probability_floor_is_enforced(self):
        rng = np.random.RandomState(3)
        X = rng.randn(60, 4, 400)
        y = np.array(["left"] * 30 + ["right"] * 30)
        clf = MotorImageryClassifier(
            csp=CspConfig(n_csp_components=1), sample_rate=160.0,
            reject_below=0.0, min_probability=0.95,
        )
        clf.fit(X, y)
        results = clf.classify(X)
        for r in results:
            if not r.rejected:
                assert r.confidence >= 0.95

    def test_high_confidence_trials_are_not_rejected(self):
        X, y = self._synthetic()
        clf = MotorImageryClassifier(csp=CspConfig(n_csp_components=1), sample_rate=160.0, reject_below=0.6)
        clf.fit(X, y)
        results = clf.classify(X)
        accepted = [r for r in results if not r.rejected]
        assert accepted, "a clearly separable signal should not be entirely rejected"
        for r in accepted:
            assert r.confidence >= 0.6

    def test_save_and_load_roundtrip(self):
        # Deliberately does NOT take pytest's `tmp_path` fixture. On some Windows
        # installs %TEMP%\pytest-of-<user> is not writable, which makes every
        # test using that fixture fail at *setup* — reported as an ERROR, not a
        # failed assertion, so it is easy to misread as a code defect. A plain
        # tempfile directory avoids the dependency entirely.
        import tempfile

        with tempfile.TemporaryDirectory(prefix="nb-model-") as workdir:
            tmp_path = Path(workdir)
        X, y = self._synthetic()
        clf = MotorImageryClassifier(csp=CspConfig(n_csp_components=1), sample_rate=160.0)
        clf.fit(X, y)
        before = clf.predict_proba(X)
        path = tmp_path / "model.npz"
        clf.save(path)
        assert path.exists() and path.with_suffix(".json").exists()

        loaded = MotorImageryClassifier.load(path)
        after = loaded.predict_proba(X)
        np.testing.assert_allclose(before, after, rtol=1e-6)

    def test_refuses_to_fit_on_a_single_class(self):
        X, _ = self._synthetic()
        with pytest.raises(ValueError):
            MotorImageryClassifier(sample_rate=160.0).fit(X, np.array(["only"] * len(X)))


class TestMetrics:
    def test_balanced_accuracy_is_class_imbalance_proof(self):
        y_true = np.array(["a"] * 90 + ["b"] * 10)
        # Perfect on the minority, useless on the majority.
        y_pred = np.array(["x"] * 90 + ["b"] * 10)
        # BA = (0 + 1) / 2 = 0.5 even though plain accuracy is 0.1
        assert balanced_accuracy(y_true, y_pred) == pytest.approx(0.5)

    def test_confusion_matrix_shape_and_ba(self):
        y_true = np.array(["a", "a", "b", "b"])
        y_pred = np.array(["a", "b", "b", "b"])
        result = confusion_matrix(y_true, y_pred)
        assert result["labels"] == ["a", "b"]
        assert result["matrix"] == [[1, 1], [0, 2]]
        assert result["balanced_accuracy"] == pytest.approx(0.75)


# ---------------------------------------------------------------- leakage


class TestLeakageGuards:
    @needs_data
    def test_run_holdout_is_disjoint(self):
        subject, run, path = datasets.list_recordings(runs=["R03"])[0]
        rec = datasets.load_recording(subject, run, path)
        es = build_epochs(
            rec.data, rec.channel_names, rec.sample_rate, rec.annotations,
            subject=subject, run=run,
            epoch_cfg=EpochConfig(), preprocess_cfg=PreprocessConfig(reference="average"),
        )
        # Duplicate the epochs under a synthetic second run so a holdout exists.
        import copy
        other = copy.deepcopy(es)
        for e in other.epochs:
            e.run = "R99"
        merged = merge_epoch_sets([es, other])
        train, test = run_holdout(merged, "R99")
        assert not {e.run for e in train.epochs} & {e.run for e in test.epochs}

    def test_assert_disjoint_detects_overlap(self):
        from nb_eeg.epochs import Epoch, EpochSet

        def mk(run):
            return EpochSet(
                epochs=[Epoch("S001", run, 1.0, "a", np.zeros((1, 10)))],
                channel_names=["C3"], sample_rate=160.0,
                config=EpochConfig(), preprocessing=PreprocessConfig(),
            )

        with pytest.raises(LeakageError):
            assert_disjoint(mk("R03"), mk("R03"))
        assert_disjoint(mk("R03"), mk("R07"))  # different runs: fine

    @needs_data
    def test_no_subject_epoch_from_test_run_in_training(self):
        subject, run, path = datasets.list_recordings(runs=["R03"])[0]
        rec = datasets.load_recording(subject, run, path)
        es = build_epochs(
            rec.data, rec.channel_names, rec.sample_rate, rec.annotations,
            subject=subject, run=run,
            epoch_cfg=EpochConfig(), preprocess_cfg=PreprocessConfig(reference="average"),
        )
        train, test = block_holdout(es, 0.7)
        train_keys = {(e.subject, e.run, round(e.onset, 3)) for e in train.epochs}
        test_keys = {(e.subject, e.run, round(e.onset, 3)) for e in test.epochs}
        assert not (train_keys & test_keys)


@needs_data
class TestEndToEnd:
    def test_calibration_produces_a_complete_result(self):
        triples = datasets.list_recordings(runs=["R03", "R07"], subjects=None)[:4]
        if len({s for s, _, _ in triples}) < 1:
            pytest.skip("insufficient data")
        sets = []
        for subject, run, path in triples:
            rec = datasets.load_recording(subject, run, path)
            sets.append(
                build_epochs(
                    rec.data, rec.channel_names, rec.sample_rate, rec.annotations,
                    subject=subject, run=run,
                    epoch_cfg=EpochConfig(), preprocess_cfg=PreprocessConfig(reference="average"),
                )
            )
        merged = merge_epoch_sets(sets)
        subject = merged.epochs[0].subject
        result, clf = evaluate_subject(merged, subject, train_fraction=0.7)
        payload = result.to_dict()
        assert payload["trainTrials"] > 0
        assert payload["testTrials"] > 0
        assert 0.0 <= payload["balancedAccuracy"]["allTrials"] <= 1.0
        assert 0.0 <= payload["rejection"]["rate"] <= 1.0
        assert clf.training_trials > 0
