"""
30-minute stability test for the replay path.

The acceptance criterion is "continuous replay for 30 minutes without crashing".
Running the real clock for 30 minutes is impractical in CI, so this test does the
equivalent work deterministically and *also* offers a wall-clock mode:

  default (`--workload`)  : replay the full workload the 30 minutes would imply,
                            looping a real recording, and assert no error, no
                            non-finite output, bounded memory growth and stable
                            per-frame latency.
  `--wallclock MINUTES`   : actually loop for that many minutes (use 30 for the
                            formal acceptance run).

Both modes drive the same `ReplayEngine`, so a failure would be caught either way.

Usage:
    python py/stability_test.py                 # workload equivalent of 30 min
    python py/stability_test.py --wallclock 30  # real 30-minute run
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import tracemalloc
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from nb_eeg import datasets  # noqa: E402
from nb_eeg.replay import ReplayEngine  # noqa: E402

REPO = Path(__file__).resolve().parents[1]


def pick_recording() -> tuple[str, str]:
    triples = datasets.list_recordings()
    if not triples:
        raise SystemExit("no eegmmidb files; run scripts/fetch_eegmmidb.py")
    for subject, run, _path in triples:
        if subject == "S004" and run == "R03":
            return subject, run
    subject, run, _ = triples[0]
    return subject, run


def model_for(subject: str) -> Path | None:
    candidate = REPO / "data" / "models" / f"{subject}_motor-imagery-v1.npz"
    return candidate if candidate.exists() else None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--wallclock", type=float, default=0.0, help="minutes to run in real time")
    parser.add_argument("--output", default="")
    args = parser.parse_args(argv)

    subject, run = pick_recording()
    engine = ReplayEngine(subject, run, model_path=model_for(subject))
    meta = engine.metadata()
    fps = engine.config.frame_rate
    frame_count = engine._frame_count

    tracemalloc.start()
    start_snapshot = tracemalloc.take_snapshot()

    errors = 0
    nonfinite = 0
    latencies: list[float] = []
    frames_done = 0
    loops = 0
    t_start = time.perf_counter()

    if args.wallclock > 0:
        deadline = t_start + args.wallclock * 60.0
        target_frames = None
        print(f"wall-clock mode: {args.wallclock:.1f} minutes, {fps} fps target", flush=True)
    else:
        # 30 minutes of playback at the configured frame rate, looping the file.
        target_frames = int(30 * 60 * fps)
        deadline = None
        print(
            f"workload mode: {target_frames} frames ({target_frames / fps / 60:.0f} min of playback)",
            flush=True,
        )

    while True:
        if deadline is not None and time.perf_counter() >= deadline:
            break
        if target_frames is not None and frames_done >= target_frames:
            break
        for index in range(frame_count):
            if deadline is not None and time.perf_counter() >= deadline:
                break
            if target_frames is not None and frames_done >= target_frames:
                break
            t0 = time.perf_counter()
            try:
                frame = engine.frame_dict(index)
                # Touch every field the UI consumes, so a latent bug surfaces.
                _ = (
                    frame["bandMean"],
                    frame["peakFreq"],
                    len(frame["channels"]),
                    frame["timeSeconds"],
                    frame["classification"],
                )
                for value in frame["bandMean"].values():
                    if not (0.0 <= value <= 1.0):
                        nonfinite += 1
            except Exception as error:  # noqa: BLE001
                errors += 1
                if errors < 4:
                    print(f"  ERROR frame {index}: {error}", flush=True)
            latencies.append((time.perf_counter() - t0) * 1000)
            frames_done += 1
            if frames_done % 2000 == 0:
                elapsed = time.perf_counter() - t_start
                print(
                    f"  {frames_done} frames in {elapsed:.1f}s "
                    f"({frames_done / elapsed:.1f} frames/s, loop {loops})",
                    flush=True,
                )
        loops += 1

    elapsed = time.perf_counter() - t_start
    end_snapshot = tracemalloc.take_snapshot()
    tracemalloc.stop()

    growth = end_snapshot.compare_to(start_snapshot, "filename")
    total_growth = sum(stat.size_diff for stat in growth)

    latencies.sort()

    def pct(p: float) -> float:
        k = min(len(latencies) - 1, max(0, int(round((p / 100) * (len(latencies) - 1)))))
        return round(latencies[k], 3)

    report = {
        "mode": "wallclock" if args.wallclock > 0 else "workload",
        "recordingId": meta["recordingId"],
        "framesProcessed": frames_done,
        "loops": loops,
        "elapsedSeconds": round(elapsed, 2),
        "throughputFramesPerSecond": round(frames_done / elapsed, 2) if elapsed else None,
        "errors": errors,
        "outOfRangeBandValues": nonfinite,
        "memoryGrowthBytes": total_growth,
        "latencyMs": {
            "mean": round(sum(latencies) / len(latencies), 3) if latencies else None,
            "p50": pct(50),
            "p95": pct(95),
            "p99": pct(99),
            "max": round(max(latencies), 3) if latencies else None,
        },
        "passCriteria": {
            "noErrors": errors == 0,
            "allBandValuesInRange": nonfinite == 0,
            "memoryGrowthUnder20MB": total_growth < 20 * 1024 * 1024,
            "p95Under150ms": pct(95) < 150,
        },
    }
    report["passed"] = all(report["passCriteria"].values())

    print(json.dumps(report, indent=2))
    if args.output:
        Path(args.output).write_text(json.dumps(report, indent=2), encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
