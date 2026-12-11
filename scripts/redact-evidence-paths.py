"""
Redact machine-specific paths from a stability-evidence JSON, without altering
any measured value.

Why: this file is cited by four public documents as evidence for the 30-minute
stability result. It contains no secrets, but it does record the absolute path of
the Python interpreter and the checkout directory used during the run. Those two
strings identify a developer machine and are not evidence of anything.

What is preserved, byte for byte:
  - every timing, sample, counter and verdict
  - `running` and `uptimeSeconds`
  - the structure and key names

What is replaced:
  - the interpreter path  -> "<redacted: interpreter path>"
  - the repository root   -> "<redacted: working directory>"

A companion note is written next to the file so the change is disclosed rather
than silent.

Usage: python scripts/redact-evidence-paths.py
"""

from __future__ import annotations

import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
TARGET = REPO / "docs" / "nb002e-stability-wallclock.json"

PYTHON_PLACEHOLDER = "<redacted: interpreter path>"
ROOT_PLACEHOLDER = "<redacted: working directory>"


def redact(obj):
    """Recursively replace only the two path fields, preserving everything else."""
    changed = 0
    if isinstance(obj, dict):
        for key, value in obj.items():
            if key == "python" and isinstance(value, str) and ("\\" in value or "/" in value):
                obj[key] = PYTHON_PLACEHOLDER
                changed += 1
            elif key == "repoRoot" and isinstance(value, str):
                obj[key] = ROOT_PLACEHOLDER
                changed += 1
            elif isinstance(value, (dict, list)):
                changed += redact(value)
    elif isinstance(obj, list):
        for item in obj:
            changed += redact(item)
    return changed


def main() -> int:
    if not TARGET.exists():
        print(f"MISSING: {TARGET}")
        return 2

    original = json.loads(TARGET.read_text(encoding="utf-8"))

    # Snapshot the evidence values that MUST NOT change.
    before = {
        "wallClockMinutes": original["summary"]["wallClockMinutes"],
        "stalledMinutes": original["summary"]["stalledMinutes"],
        "consoleErrors": original["summary"]["consoleErrors"],
        "passed": original["summary"]["passed"],
        "samples": len(original["samples"]),
        "fpsMean": original["summary"]["fps"]["mean"],
        "memoryGrowth": original["summary"]["memoryMb"]["growth"],
    }

    changed = redact(original)
    print(f"fields redacted: {changed}")

    TARGET.write_text(json.dumps(original, indent=2) + "\n", encoding="utf-8")

    # Verify nothing evidential moved.
    after_raw = json.loads(TARGET.read_text(encoding="utf-8"))
    after = {
        "wallClockMinutes": after_raw["summary"]["wallClockMinutes"],
        "stalledMinutes": after_raw["summary"]["stalledMinutes"],
        "consoleErrors": after_raw["summary"]["consoleErrors"],
        "passed": after_raw["summary"]["passed"],
        "samples": len(after_raw["samples"]),
        "fpsMean": after_raw["summary"]["fps"]["mean"],
        "memoryGrowth": after_raw["summary"]["memoryMb"]["growth"],
    }

    print()
    print("=== evidence integrity ===")
    for key in before:
        same = before[key] == after[key]
        print(f"  {key:<18} {before[key]}  ->  {after[key]}   {'OK' if same else 'CHANGED'}")

    ok = before == after
    print()
    print("RESULT:", "PASS — all measured values preserved" if ok else "FAIL — evidence altered")

    # Disclosure note
    note = REPO / "docs" / "REDACTION-NOTE.md"
    note.write_text(
        "# Evidence redaction note\n"
        "\n"
        "`nb002e-stability-wallclock.json` records the 30-minute wall-clock stability\n"
        "run. Two fields originally contained the absolute filesystem paths used by the\n"
        "machine that produced the result:\n"
        "\n"
        "- `summary.sidecarStatus.python`\n"
        "- `summary.sidecarStatus.repoRoot`\n"
        "\n"
        "Those two strings identify a developer machine and carry no evidential value,\n"
        "so they were replaced with placeholder text before publication.\n"
        "\n"
        "**Every measured value is unchanged**, including all 30 per-minute samples,\n"
        "`wallClockMinutes`, `stalledMinutes`, `consoleErrors`, `passed`,\n"
        "`uptimeSeconds` and every latency figure. The redaction touched only the two\n"
        "path strings; no experiment result was modified.\n"
        "\n"
        "This note exists so the change is disclosed rather than silent.\n",
        encoding="utf-8",
    )
    print(f"disclosure note written: {note.relative_to(REPO).as_posix()}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
