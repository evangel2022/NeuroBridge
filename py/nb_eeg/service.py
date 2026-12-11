"""
Command-line bridge between the Tauri backend and the Python EEG pipeline.

The Rust side spawns this with a JSON request on stdin and reads one JSON
response from stdout. Keeping a single long-lived process per session (via
`serve`) avoids re-filtering the recording on every frame request.

Commands
--------
  list-recordings          what is available locally
  open         {subject, run, model, config}   build a replay engine
  metadata     {}                              engine metadata
  frame        {index}                         one ReplayFrame
  frames       {start, count, step}            a slice of frames
  classify     {subject, run, model}           full-recording trial predictions
  benchmark    {subject, run, model, frames}   latency measurement
  serve                                        line-delimited REPL (one JSON/line)

Every response is `{"ok": true, ...}` or `{"ok": false, "error": "..."}`, so the
caller never has to parse free-form output.
"""

from __future__ import annotations

import json
import statistics
import sys
import time
import traceback
from pathlib import Path

# Allow running as a plain script from the repository root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nb_eeg import datasets  # noqa: E402
from nb_eeg.replay import ReplayConfig, ReplayEngine  # noqa: E402

REPO = Path(__file__).resolve().parents[2]


def _ok(**payload) -> dict:
    return {"ok": True, **payload}


def _err(message: str, detail: str = "") -> dict:
    return {"ok": False, "error": message, "detail": detail}


def _model_path(subject: str, run: str | None = None) -> Path | None:
    candidate = REPO / "data" / "models" / f"{subject}_motor-imagery-v1.npz"
    return candidate if candidate.exists() else None


def cmd_list_recordings(request: dict) -> dict:
    triples = datasets.list_recordings()
    by_subject: dict[str, list[str]] = {}
    for subject, run, path in triples:
        by_subject.setdefault(subject, []).append(run)
    models = {
        p.stem.replace("_motor-imagery-v1", ""): str(p.relative_to(REPO))
        for p in (REPO / "data" / "models").glob("*_motor-imagery-v1.npz")
    }
    return _ok(
        dataset=datasets.DATASET_INFO,
        availability=datasets.describe_availability(),
        recordings=[
            {"subject": s, "runs": sorted(r), "model": models.get(s)}
            for s, r in sorted(by_subject.items())
        ],
        models=models,
    )


def cmd_open(request: dict) -> dict:
    subject = request.get("subject")
    run = request.get("run")
    if not subject or not run:
        return _err("open requires 'subject' and 'run'")
    cfg_in = request.get("config") or {}
    config = ReplayConfig(**cfg_in)
    model = request.get("model")
    model_path = Path(model) if model else _model_path(subject, run)
    engine = ReplayEngine(subject, run, config=config, model_path=model_path)
    # Optional override so the UI can demonstrate the rejection state.
    if request.get("reject_below") is not None and engine.classifier is not None:
        engine.classifier.reject_below = float(request["reject_below"])
    _ENGINES["default"] = engine
    return _ok(metadata=engine.metadata())


def _engine(request: dict) -> ReplayEngine | None:
    key = request.get("session", "default")
    return _ENGINES.get(key)


def cmd_metadata(request: dict) -> dict:
    engine = _engine(request)
    if engine is None:
        return _err("no open recording; call 'open' first")
    return _ok(metadata=engine.metadata())


def cmd_frame(request: dict) -> dict:
    engine = _engine(request)
    if engine is None:
        return _err("no open recording")
    index = int(request.get("index", 0))
    started = time.perf_counter()
    frame = engine.frame_dict(index)
    return _ok(frame=frame, latencyMs=round((time.perf_counter() - started) * 1000, 3))


def cmd_frames(request: dict) -> dict:
    engine = _engine(request)
    if engine is None:
        return _err("no open recording")
    start = int(request.get("start", 0))
    count = min(int(request.get("count", 50)), 5000)
    step = max(1, int(request.get("step", 1)))
    started = time.perf_counter()
    out = [engine.frame_dict(start + i * step) for i in range(count)]
    elapsed = time.perf_counter() - started
    return _ok(frames=out, latencyMs=round(elapsed * 1000, 3), count=len(out))


def cmd_classify(request: dict) -> dict:
    subject = request.get("subject")
    run = request.get("run")
    if not subject or not run:
        return _err("classify requires 'subject' and 'run'")
    engine = _ENGINES.get("default")
    if engine is None or engine.recording_id != f"{subject}{run}":
        model = request.get("model")
        model_path = Path(model) if model else _model_path(subject)
        engine = ReplayEngine(subject, run, model_path=model_path)
        _ENGINES["default"] = engine
    results = []
    for onset, code in engine.trials:
        idx = int((onset + 1.0) * engine.config.frame_rate)
        frame = engine.frame_dict(idx)
        if frame.classification:
            results.append(
                {
                    "onset": onset,
                    "trueCode": code,
                    **frame.to_dict()["classification"],
                }
            )
    return _ok(predictions=results, count=len(results), model=engine.model_version)


def cmd_benchmark(request: dict) -> dict:
    subject = request.get("subject", "S004")
    run = request.get("run", "R03")
    frames = int(request.get("frames", 400))
    model = request.get("model")
    model_path = Path(model) if model else _model_path(subject)

    t0 = time.perf_counter()
    engine = ReplayEngine(subject, run, model_path=model_path)
    open_ms = (time.perf_counter() - t0) * 1000

    latencies: list[float] = []
    for i in range(min(frames, engine._frame_count)):
        s = time.perf_counter()
        engine.frame_dict(i)
        # Serialising is part of the end-to-end cost the UI pays.
        json.dumps(engine.frame_dict(i))
        latencies.append((time.perf_counter() - s) * 1000)

    latencies.sort()

    def pct(p: float) -> float:
        if not latencies:
            return float("nan")
        k = min(len(latencies) - 1, max(0, int(round((p / 100) * (len(latencies) - 1)))))
        return round(latencies[k], 3)

    return _ok(
        recordingId=engine.recording_id,
        openMs=round(open_ms, 2),
        frames=len(latencies),
        meanMs=round(statistics.fmean(latencies), 3) if latencies else None,
        p50Ms=pct(50),
        p95Ms=pct(95),
        p99Ms=pct(99),
        maxMs=round(max(latencies), 3) if latencies else None,
        achievableFps=round(1000 / statistics.fmean(latencies), 1) if latencies else None,
    )


COMMANDS = {
    "list-recordings": cmd_list_recordings,
    "open": cmd_open,
    "metadata": cmd_metadata,
    "frame": cmd_frame,
    "frames": cmd_frames,
    "classify": cmd_classify,
    "benchmark": cmd_benchmark,
}

_ENGINES: dict[str, ReplayEngine] = {}


def handle(request: dict) -> dict:
    command = request.get("command")
    handler = COMMANDS.get(command)
    if handler is None:
        return _err(f"unknown command '{command}'", detail=", ".join(sorted(COMMANDS)))
    try:
        return handler(request)
    except Exception as error:  # noqa: BLE001 - the caller needs a message, not a crash
        return _err(str(error), detail=traceback.format_exc(limit=4))


def main(argv: list[str]) -> int:
    if "serve" in argv:
        # Line-delimited JSON REPL: one request per line, one response per line.
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                request = json.loads(line)
            except json.JSONDecodeError as error:
                print(json.dumps(_err(f"invalid JSON: {error}")), flush=True)
                continue
            print(json.dumps(handle(request)), flush=True)
        return 0

    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps(_err("no request on stdin")))
        return 2
    try:
        request = json.loads(raw)
    except json.JSONDecodeError as error:
        print(json.dumps(_err(f"invalid JSON: {error}")))
        return 2
    response = handle(request)
    print(json.dumps(response))
    return 0 if response.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
