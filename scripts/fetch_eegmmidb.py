"""
Downloads a small, reproducible subset of the PhysioNet EEG Motor Movement/Imagery
Dataset (eegmmidb 1.0.0) and verifies each file against the publisher's SHA256SUMS.

Dataset
-------
Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0). PhysioNet.
RRID:SCR_007345. https://doi.org/10.13026/C28G6P
Licence: Open Data Commons Attribution License v1.0 (ODC-By 1.0).

Why a subset
------------
The full set is 1.9 GB compressed / 3.4 GB uncompressed. NB-UI-002 needs real
data with enough runs for a strict train/test split and a cross-session check,
so we fetch a fixed list of subjects and runs:

* S001..S010, runs R03, R04, R07, R08, R11, R12
  (R03/R07/R11 = left vs right fist imagery; R04/R08/R12 = both fists vs both feet)
* Each subject/run file is ~2.6 MB, so this is roughly 60 files / ~160 MB.

The file list, URLs and hashes are recorded so the fetch is byte-reproducible.

Usage: python scripts/fetch_eegmmidb.py [--subjects 1,2,3] [--runs R03,R04]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = "https://physionet.org/files/eegmmidb/1.0.0"
DATASET_DIR = Path(__file__).resolve().parent.parent / "data" / "eegmmidb"

DEFAULT_SUBJECTS = list(range(1, 11))
# Motor *imagery* runs only: R03/R07/R11 = left vs right fist imagery,
# R04/R08/R12 = both fists vs both feet imagery. R01/R02 are eyes-open/closed
# baselines and R05/R06/R09/R10/R13/R14 are *executed* movement; mixing them in
# would confound the classifier, so they are excluded deliberately.
DEFAULT_RUNS = ["R03", "R04", "R07", "R08", "R11", "R12"]


def fetch_bytes(url: str, retries: int = 6) -> bytes:
    """
    Download a whole response body, retrying transient network failures.

    `http.client.IncompleteRead` is caught explicitly: PhysioNet intermittently
    terminates a transfer mid-body, which surfaces as an exception raised during
    `read()` *after* the response object was created. Retrying the whole request
    is the only reliable recovery, and the caller re-verifies the SHA-256 so a
    partial body can never be accepted.
    """
    import http.client

    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            request = urllib.request.Request(
                url, headers={"User-Agent": "NeuroBridge/0.2 (research; ODC-By 1.0)"}
            )
            with urllib.request.urlopen(request, timeout=180) as response:
                data = response.read()
                expected = response.headers.get("Content-Length")
                if expected is not None and len(data) != int(expected):
                    raise http.client.IncompleteRead(data, int(expected) - len(data))
                return data
        except (
            urllib.error.URLError,
            TimeoutError,
            ConnectionError,
            http.client.IncompleteRead,
            http.client.RemoteDisconnected,
            OSError,
        ) as error:
            last_error = error
            wait = min(30, 2 * attempt)
            print(f"    retry {attempt}/{retries} after {wait}s: {type(error).__name__}", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"failed to fetch {url}: {last_error}")


def parse_sha256sums(text: str) -> dict[str, str]:
    """Parse PhysioNet's SHA256SUMS.txt ('<hash>  <path>' per line)."""
    table: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) >= 2:
            digest, name = parts[0].lower(), parts[-1].lstrip("*")
            table[name.replace("./", "")] = digest
    return table


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch a reproducible EEGMMIDB subset.")
    parser.add_argument("--subjects", default="", help="comma list, e.g. 1,2,3 (default 1..10)")
    parser.add_argument("--runs", default="", help="comma list, e.g. R03,R04 (default imagery runs)")
    parser.add_argument("--force", action="store_true", help="re-download even if present")
    args = parser.parse_args()

    subjects = (
        [int(s) for s in args.subjects.split(",") if s.strip()]
        if args.subjects
        else DEFAULT_SUBJECTS
    )
    runs = [r.strip() for r in args.runs.split(",") if r.strip()] if args.runs else DEFAULT_RUNS

    DATASET_DIR.mkdir(parents=True, exist_ok=True)

    print("Fetching SHA256SUMS.txt ...", flush=True)
    sums_text = fetch_bytes(f"{BASE_URL}/SHA256SUMS.txt").decode("utf-8", "replace")
    sums = parse_sha256sums(sums_text)
    (DATASET_DIR / "SHA256SUMS.txt").write_text(sums_text, encoding="utf-8")
    print(f"  {len(sums)} published hashes", flush=True)

    manifest: dict = {
        "dataset": "PhysioNet EEG Motor Movement/Imagery Dataset (eegmmidb) 1.0.0",
        "doi": "10.13026/C28G6P",
        "citation": (
            "Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0). "
            "PhysioNet. RRID:SCR_007345."
        ),
        "license": "Open Data Commons Attribution License v1.0 (ODC-By 1.0)",
        "license_url": "https://opendatacommons.org/licenses/by/1-0/",
        "source_url": f"{BASE_URL}/",
        "subjects": subjects,
        "runs": runs,
        "files": [],
    }

    total = len(subjects) * len(runs)
    done = 0
    failures: list[str] = []

    for subject in subjects:
        for run in runs:
            done += 1
            name = f"S{subject:03d}{run}"
            rel = f"S{subject:03d}/{name}.edf"
            target = DATASET_DIR / rel
            expected = sums.get(rel)

            if expected is None:
                print(f"[{done}/{total}] {rel}: NOT IN SHA256SUMS - skipped", flush=True)
                failures.append(rel)
                continue

            if target.exists() and not args.force:
                actual = sha256_of(target)
                if actual == expected:
                    print(f"[{done}/{total}] {rel}: cached, hash OK", flush=True)
                    manifest["files"].append(
                        {"path": rel, "bytes": target.stat().st_size, "sha256": actual, "verified": True}
                    )
                    continue
                print(f"[{done}/{total}] {rel}: cached but hash mismatch, re-downloading", flush=True)

            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                blob = fetch_bytes(f"{BASE_URL}/{rel}")
            except RuntimeError as error:
                print(f"[{done}/{total}] {rel}: DOWNLOAD FAILED - {error}", flush=True)
                failures.append(rel)
                continue

            target.write_bytes(blob)
            actual = sha256_of(target)
            ok = actual == expected
            print(
                f"[{done}/{total}] {rel}: {len(blob) / 1e6:.2f} MB hash {'OK' if ok else 'MISMATCH'}",
                flush=True,
            )
            if not ok:
                failures.append(rel)
            manifest["files"].append(
                {"path": rel, "bytes": len(blob), "sha256": actual, "verified": ok}
            )

    manifest["total_files"] = len(manifest["files"])
    manifest["verified_files"] = sum(1 for f in manifest["files"] if f["verified"])
    manifest["failed"] = failures
    (DATASET_DIR / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )

    print(
        f"\nDone: {manifest['verified_files']}/{manifest['total_files']} verified, "
        f"{len(failures)} failed",
        flush=True,
    )
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
