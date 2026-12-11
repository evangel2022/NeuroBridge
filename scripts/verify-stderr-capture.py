"""
Verify that stderr capture still works after adding CREATE_NO_WINDOW.

Adding a process creation flag must not break diagnostics. The Rust side pipes
stdin/stdout/stderr explicitly; the console flag only suppresses the *console
window*, not the pipes. This test proves that by spawning a deliberately broken
Python service the same way and checking the error text is retrievable.

Runs on Windows only (the flag is Windows-specific).

Usage: python scripts/verify-stderr-capture.py
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

CREATE_NO_WINDOW = 0x0800_0000


def run_child(python: str, script: Path, creationflags: int) -> tuple[int, str, str]:
    proc = subprocess.run(
        [python, str(script), "serve"],
        cwd=REPO,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=45,
        creationflags=creationflags,
    )
    return proc.returncode, proc.stdout.decode(errors="replace"), proc.stderr.decode(errors="replace")


def main() -> int:
    print("=" * 68)
    print("VERIFY STDERR CAPTURE (with CREATE_NO_WINDOW)")
    print("=" * 68)

    if sys.platform != "win32":
        print("SKIP: Windows-only flag")
        return 0

    python = sys.executable
    print(f"python: {python}")

    with tempfile.TemporaryDirectory() as tmp:
        broken = Path(tmp) / "broken_service.py"
        broken.write_text(
            "import sys\n"
            "sys.stderr.write('SENTINEL_DIAGNOSTIC_LINE\\n')\n"
            "sys.stderr.flush()\n"
            "sys.exit(3)\n",
            encoding="utf-8",
        )

        checks = []
        for label, flags in (("no flag", 0), ("CREATE_NO_WINDOW", CREATE_NO_WINDOW)):
            rc, out, err = run_child(python, broken, flags)
            captured = "SENTINEL_DIAGNOSTIC_LINE" in err
            checks.append((label, rc, captured, err.strip()[:60]))
            print(f"\n[{label}]")
            print(f"  exit code        : {rc}")
            print(f"  stderr captured  : {captured}")
            print(f"  stderr (first 60): {err.strip()[:60]}")

        ok = all(c[2] for c in checks)
        print("\n" + "=" * 68)
        if ok:
            print("PASS: stderr is captured both with and without the console flag.")
            print("      Hiding the console did not break diagnostics.")
            return 0
        print("FAIL: stderr capture does not work — diagnostics are broken.")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
