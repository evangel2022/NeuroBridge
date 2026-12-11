"""
Pre-commit safety scan for a single file.

Checks the specified file for credentials, private keys, machine-specific paths
and other content that should not be published. Read-only.

Usage: python scripts/scan-file-for-secrets.py <path>
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

PATTERNS = {
    "OpenAI/sk key": r"sk-[A-Za-z0-9]{20,}",
    "GitHub token": r"gh[pousr]_[A-Za-z0-9]{20,}",
    "AWS key": r"AKIA[0-9A-Z]{16}",
    "Slack token": r"xox[baprs]-[A-Za-z0-9-]{10,}",
    "private key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "JWT": r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
}

# Informational: recorded evidence may legitimately cite a local path, but it is
# worth surfacing so the decision to publish is deliberate.
ADVISORY = {
    "Windows user path": r"[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+",
    "email address": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
}


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: scan-file-for-secrets.py <path>")
        return 2

    path = Path(sys.argv[1])
    if not path.exists():
        print(f"MISSING: {path}")
        return 2

    text = path.read_text(encoding="utf-8", errors="replace")
    print(f"file : {path}")
    print(f"bytes: {len(text.encode('utf-8'))}")
    print()

    problems: list[str] = []
    print("=== credential patterns ===")
    for name, pattern in PATTERNS.items():
        hits = [m.group(0) for m in re.finditer(pattern, text)]
        if hits:
            for h in hits[:3]:
                problems.append(f"{name}: {h[:40]}")
            print(f"  [{name}] {len(hits)} hit(s)")
    if not problems:
        print("  none")

    print("\n=== advisory (not blocking) ===")
    any_advisory = False
    for name, pattern in ADVISORY.items():
        hits = [m.group(0) for m in re.finditer(pattern, text)]
        if hits:
            any_advisory = True
            uniq = sorted(set(hits))
            print(f"  [{name}] {len(hits)} hit(s): {', '.join(uniq[:4])}")
    if not any_advisory:
        print("  none")

    print()
    if problems:
        print("RESULT: BLOCKED — credentials found")
        return 1
    print("RESULT: PASS — no credentials")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
