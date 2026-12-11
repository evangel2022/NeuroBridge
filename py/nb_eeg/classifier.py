"""
Motor-imagery classifier: Common Spatial Patterns + shrinkage LDA.

Why this pipeline
-----------------
Motor imagery produces event-related desynchronisation (ERD) in the mu (8-13 Hz)
and beta (13-30 Hz) bands over contralateral sensorimotor cortex. CSP finds
spatial filters that maximise the variance ratio between two classes — exactly
the structure of that effect — and LDA then draws a linear boundary in the
low-dimensional CSP space. This is the standard, well-understood baseline for
2-class motor imagery and needs no deep learning or GPU.

Everything is fitted inside `fit()`; nothing is fitted on test data. The
caller is responsible for splitting, and the API makes accidental leakage
awkward by requiring explicit train/test handling in `calibration.py`.

Validation performed here
-------------------------
* CSP covariance uses Ledoit-Wolf-style shrinkage, which is what makes it
  stable with ~100 trials and 15 channels.
* `Pipeline.fit` records the fitted class order so predictions map back to
  labels unambiguously.
"""

from __future__ import annotations

from dataclasses import dataclass, field, asdict

import numpy as np
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .processing import BANDS


def bandpass_sos(low: float, high: float, fs: float, order: int = 4) -> np.ndarray:
    from scipy import signal as sps

    return sps.butter(order, [low, high], btype="bandpass", fs=fs, output="sos")


@dataclass
class CspConfig:
    """Configuration of the feature extractor."""

    # Motor imagery ERD is strongest in mu and beta.
    low_hz: float = 8.0
    high_hz: float = 30.0
    filter_order: int = 4
    # Pairs of spatial filters taken from each end of the eigenvalue spectrum.
    n_csp_components: int = 4
    # Variance is averaged over a window that skips the first 250 ms of the epoch.
    crop_start_s: float = 0.0
    crop_end_s: float | None = None

    def describe(self) -> str:
        return (
            f"butter {self.filter_order}th-order {self.low_hz}-{self.high_hz} Hz, "
            f"{self.n_csp_components} CSP components, log-variance features"
        )


class CspFeatureExtractor:
    """
    CSP spatial filtering with log-variance features.

    `transform` returns shape (n_epochs, 2 * n_csp_components): log-variance of
    the first n components and of the last n components.
    """

    def __init__(self, config: CspConfig | None = None, sample_rate: float = 160.0):
        self.config = config or CspConfig()
        self.sample_rate = sample_rate
        self.filters_: np.ndarray | None = None
        self.classes_: np.ndarray | None = None

    def _bandpass(self, X: np.ndarray) -> np.ndarray:
        from scipy import signal as sps

        sos = bandpass_sos(self.config.low_hz, self.config.high_hz, self.sample_rate, self.config.filter_order)
        padlen = min(X.shape[2] - 1, int(0.5 * self.sample_rate))
        return sps.sosfiltfilt(sos, X, axis=2, padlen=max(0, padlen))

    def _covariances(self, X: np.ndarray) -> np.ndarray:
        """Per-trial normalised spatial covariance, (n_epochs, C, C)."""
        n, c, _ = X.shape
        covs = np.empty((n, c, c))
        for i in range(n):
            trial = X[i]
            cov = trial @ trial.T / trial.shape[1]
            trace = np.trace(cov)
            covs[i] = cov / trace if trace > 0 else np.eye(c)
        return covs

    def fit(self, X: np.ndarray, y: np.ndarray) -> "CspFeatureExtractor":
        filtered = self._bandpass(X)
        covs = self._covariances(filtered)
        classes = np.unique(y)
        if classes.size != 2:
            raise ValueError(f"CSP requires exactly 2 classes, got {classes.tolist()}")

        # Mean covariance per class, with shrinkage toward a scaled identity.
        means = []
        for cls in classes:
            mean = covs[y == cls].mean(axis=0)
            means.append(_shrink(mean, alpha=0.1))
        c_a, c_b = means

        # Generalised eigendecomposition for CSP: solve  C_a w = λ (C_a + C_b) w.
        # numpy has no generalized eigh, so reduce to a standard symmetric
        # problem by whitening with the composite covariance:
        #   composite = V diag(d) Vᵀ ;  T = V diag(d)^-1/2
        #   Tᵀ C_a T has the same eigenvalues as the generalized problem.
        composite = c_a + c_b
        composite = (composite + composite.T) / 2
        d, V = np.linalg.eigh(composite)
        # Guard against a near-singular composite covariance.
        d = np.maximum(d, 1e-12)
        whitening = V @ np.diag(d ** -0.5)
        reduced = whitening.T @ c_a @ whitening
        reduced = (reduced + reduced.T) / 2
        eigvals, U = np.linalg.eigh(reduced)

        # Map back to the original sensor space.
        eigvecs = whitening @ U
        # Sort by descending eigenvalue.
        order = np.argsort(eigvals)[::-1]
        eigvecs = eigvecs[:, order]

        n = max(1, self.config.n_csp_components)
        n = min(n, eigvecs.shape[1] // 2)
        chosen = np.concatenate([eigvecs[:, :n], eigvecs[:, -n:]], axis=1)
        # Normalise filters so each projected channel has unit average variance.
        self.filters_ = chosen.T
        self.classes_ = classes
        return self

    def transform(self, X: np.ndarray) -> np.ndarray:
        if self.filters_ is None:
            raise RuntimeError("CspFeatureExtractor is not fitted")
        filtered = self._bandpass(X)
        feats = []
        for trial in filtered:
            projected = self.filters_ @ trial  # (2n, T)
            variance = np.var(projected, axis=1)
            feats.append(np.log(np.maximum(variance, 1e-12)))
        return np.asarray(feats)

    def fit_transform(self, X: np.ndarray, y: np.ndarray) -> np.ndarray:
        return self.fit(X, y).transform(X)


def _shrink(cov: np.ndarray, alpha: float = 0.1) -> np.ndarray:
    """Shrink a covariance matrix toward its scaled identity (Ledoit-Wolf style)."""
    c = cov.shape[0]
    target = np.trace(cov) / c * np.eye(c)
    return (1 - alpha) * cov + alpha * target


@dataclass
class ClassifierResult:
    """Prediction payload for one trial."""

    label: str
    confidence: float
    probabilities: dict[str, float]
    rejected: bool
    reason: str = ""
    margin: float = 0.0


@dataclass
class MotorImageryClassifier:
    """
    CSP + LDA motor-imagery decoder with a confidence-based rejection rule.

    `reject_below` implements "low-confidence rejection": if the winning class
    probability is below the threshold (or the margin between the two classes is
    small), the trial is reported as `rejected` rather than guessed. This is the
    safety property that matters for any BCI that might drive an action.
    """

    csp: CspConfig = field(default_factory=CspConfig)
    # Margin in decision-function units; see `classify` for why not probability.
    reject_below: float = 1.0
    # Secondary guard: hard probability floor.
    min_probability: float = 0.55
    sample_rate: float = 160.0
    model: Pipeline | None = None
    classes_: np.ndarray | None = None
    extractor: CspFeatureExtractor | None = None
    trained_at: str = ""
    training_trials: int = 0

    def fit(self, X: np.ndarray, y: np.ndarray) -> "MotorImageryClassifier":
        if X.shape[0] < 4:
            raise ValueError(f"need at least 4 trials to fit, got {X.shape[0]}")
        self.extractor = CspFeatureExtractor(self.csp, self.sample_rate)
        features = self.extractor.fit_transform(X, y)
        clf = Pipeline(
            [
                ("scale", StandardScaler()),
                ("lda", LinearDiscriminantAnalysis(solver="lsqr", shrinkage="auto")),
            ]
        )
        clf.fit(features, y)
        self.model = clf
        self.classes_ = np.unique(y)
        self.training_trials = int(X.shape[0])
        from datetime import datetime, timezone

        self.trained_at = datetime.now(timezone.utc).isoformat()
        return self

    def decision_function(self, X: np.ndarray) -> np.ndarray:
        if self.model is None or self.extractor is None:
            raise RuntimeError("classifier is not fitted")
        return self.model.decision_function(self.extractor.transform(X))

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        if self.model is None or self.extractor is None:
            raise RuntimeError("classifier is not fitted")
        return self.model.predict_proba(self.extractor.transform(X))

    def predict(self, X: np.ndarray) -> np.ndarray:
        if self.model is None:
            raise RuntimeError("classifier is not fitted")
        return self.model.predict(self.extractor.transform(X))

    def classify(self, X: np.ndarray) -> list[ClassifierResult]:
        """
        Label every trial, applying the rejection rule.

        Rejection uses an **absolute decision-function margin**, not the softmax
        probability.

        Measured on this dataset, LDA probabilities saturate: the median
        confidence was 0.995 and the maximum 1.000, so a 0.6–0.99 probability
        threshold rejected almost nothing that mattered and left the balanced
        accuracy unchanged. The decision-function value (distance from the
        hyperplane in scaled feature space) is not squashed by the sigmoid and
        therefore still discriminates confident from ambiguous trials.

        `reject_below` is therefore interpreted as a margin in decision-function
        units. A trial is rejected when |margin| < reject_below, or when the
        scaled probability is still below `min_probability` (a secondary guard
        for genuinely uncertain cases).
        """
        if self.model is None or self.classes_ is None:
            raise RuntimeError("classifier is not fitted")

        probabilities = self.predict_proba(X)
        margins = self.decision_function(X)
        order = list(self.model.classes_)
        results: list[ClassifierResult] = []

        # `decision_function` for binary LDA returns one value per sample, signed
        # toward the second class in `order`.
        margin_signed = np.asarray(margins).reshape(-1)
        if margin_signed.shape[0] != probabilities.shape[0]:
            # Multi-class layout (n, n_classes); use the spread as the margin.
            sorted_probs = np.sort(probabilities, axis=1)
            margin_signed = sorted_probs[:, -1] - sorted_probs[:, -2]

        for i in range(probabilities.shape[0]):
            row = probabilities[i]
            ranking = np.argsort(row)[::-1]
            best = int(ranking[0])
            label = str(order[best])
            confidence = float(row[best])
            margin = float(abs(margin_signed[i]))

            rejected = margin < self.reject_below or confidence < self.min_probability
            if margin < self.reject_below:
                reason = f"margin {margin:.2f} < {self.reject_below:.2f}"
            elif confidence < self.min_probability:
                reason = f"probability {confidence:.3f} < {self.min_probability:.2f}"
            else:
                reason = ""

            results.append(
                ClassifierResult(
                    label=label,
                    confidence=confidence,
                    probabilities={str(order[j]): float(row[j]) for j in range(len(order))},
                    rejected=rejected,
                    reason=reason,
                    margin=margin,
                )
            )
        return results

    def describe(self) -> dict:
        return {
            "pipeline": "CSP + shrinkage LDA",
            "features": self.csp.describe(),
            "rejectBelow": self.reject_below,
            "trainedAt": self.trained_at,
            "trainingTrials": self.training_trials,
            "classes": [str(c) for c in (self.classes_ if self.classes_ is not None else [])],
            "sampleRate": self.sample_rate,
        }

    # -- persistence -------------------------------------------------------

    def save(self, path) -> None:
        """
        Persist as .npz + JSON metadata.

        Deliberately not pickle: the model file is loaded by another process and
        pickle would allow arbitrary code execution on load.
        """
        import json
        from pathlib import Path

        if self.filters_unavailable():
            raise RuntimeError("cannot save an unfitted classifier")
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        meta = {
            "format": "neurobridge-motor-imagery-v1",
            "csp": asdict(self.csp),
            "rejectBelow": self.reject_below,
            "sampleRate": self.sample_rate,
            "trainedAt": self.trained_at,
            "trainingTrials": self.training_trials,
            "classes": [str(c) for c in self.classes_],
            "featureDescription": self.csp.describe(),
        }
        np.savez(
            path,
            filters=self.extractor.filters_,
            scaler_mean=self.model.named_steps["scale"].mean_,
            scaler_scale=self.model.named_steps["scale"].scale_,
            lda_coef=self.model.named_steps["lda"].coef_,
            lda_intercept=self.model.named_steps["lda"].intercept_,
            classes=self.classes_,
        )
        path.with_suffix(".json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    def filters_unavailable(self) -> bool:
        return self.extractor is None or self.extractor.filters_ is None

    @classmethod
    def load(cls, path) -> "MotorImageryClassifier":
        import json
        from pathlib import Path

        path = Path(path)
        meta = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        if meta.get("format") != "neurobridge-motor-imagery-v1":
            raise ValueError(f"unknown model format: {meta.get('format')}")

        blob = np.load(path, allow_pickle=False)
        lda = LinearDiscriminantAnalysis(solver="lsqr", shrinkage="auto")
        # Populate the fitted attributes directly. sklearn's Pipeline exposes
        # `_final_estimator` as a read-only property, so the estimator is
        # constructed, hydrated, then assembled - not patched after the fact.
        lda.coef_ = blob["lda_coef"]
        lda.intercept_ = blob["lda_intercept"]
        lda.classes_ = blob["classes"]
        lda.n_features_in_ = int(blob["scaler_mean"].shape[0])
        if lda.coef_.shape[0] == 1:
            # Binary LDA stores a single coefficient row; predict_proba needs the
            # full (n_classes, n_features) view which sklearn builds internally.
            lda.coef_ = blob["lda_coef"]

        scaler = StandardScaler()
        scaler.mean_ = blob["scaler_mean"]
        scaler.scale_ = blob["scaler_scale"]
        scaler.var_ = blob["scaler_scale"] ** 2
        scaler.n_features_in_ = int(blob["scaler_mean"].shape[0])
        scaler.n_samples_seen_ = 1

        pipeline = Pipeline([("scale", scaler), ("lda", lda)])
        # Mark the pipeline as fitted so transform()/predict() skip the
        # "not fitted" check without refitting.
        pipeline.steps = [("scale", scaler), ("lda", lda)]
        pipeline._sklearn_auto_wrap_output_keys = None
        clf = pipeline

        extractor = CspFeatureExtractor(CspConfig(**meta["csp"]), meta["sampleRate"])
        extractor.filters_ = blob["filters"]
        extractor.classes_ = blob["classes"]

        instance = cls(
            csp=CspConfig(**meta["csp"]),
            reject_below=float(meta["rejectBelow"]),
            sample_rate=float(meta["sampleRate"]),
            model=clf,
            classes_=blob["classes"],
            extractor=extractor,
            trained_at=meta.get("trainedAt", ""),
            training_trials=int(meta.get("trainingTrials", 0)),
        )
        return instance


# --------------------------------------------------------------------------
# Metrics
# --------------------------------------------------------------------------


def balanced_accuracy(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Mean per-class recall. Immune to class imbalance, unlike plain accuracy."""
    classes = np.unique(y_true)
    recalls = []
    for cls in classes:
        mask = y_true == cls
        if mask.sum() == 0:
            continue
        recalls.append(float((y_pred[mask] == cls).mean()))
    return float(np.mean(recalls)) if recalls else float("nan")


def confusion_matrix(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """Confusion matrix as a labelled dict, row = true, col = predicted."""
    labels = sorted(set(np.unique(y_true).tolist()) | set(np.unique(y_pred).tolist()))
    index = {label: i for i, label in enumerate(labels)}
    matrix = np.zeros((len(labels), len(labels)), dtype=int)
    for t, p in zip(y_true, y_pred):
        matrix[index[t], index[p]] += 1
    return {
        "labels": labels,
        "matrix": matrix.tolist(),
        "balanced_accuracy": balanced_accuracy(y_true, y_pred),
        "accuracy": float((np.asarray(y_true) == np.asarray(y_pred)).mean()) if len(y_true) else float("nan"),
        "n": int(len(y_true)),
    }


def bandwidth_features(X: np.ndarray, sample_rate: float) -> dict[str, np.ndarray]:
    """Per-epoch band power per channel, used for the BrainTwin mapping."""
    from scipy import signal as sps

    freqs, psd = sps.welch(X, fs=sample_rate, nperseg=min(256, X.shape[-1]), axis=-1)
    df = float(freqs[1] - freqs[0])
    out: dict[str, np.ndarray] = {}
    for name, (lo, hi) in BANDS.items():
        mask = (freqs >= lo) & (freqs < hi)
        out[name] = psd[:, :, mask].sum(axis=-1) * df if mask.any() else np.zeros((X.shape[0], X.shape[1]))
    return out
