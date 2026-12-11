"""
P2 — Pre-commit security audit.

Scans EXACTLY the files Git is about to commit (not the working tree), which is
what matters: something ignored by .gitignore cannot be published.

Refuses to proceed if any credential, private key, or raw EEG data would be
committed. Prints the complete commit manifest.

Usage: python scripts/p2-precommit-audit.py
"""

from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# Things that must never appear in a public commit.
CRITICAL_PATTERNS = {
    "OpenAI key": r"sk-[A-Za-z0-9]{20,}",
    "GitHub token": r"gh[pousr]_[A-Za-z0-9]{20,}",
    "AWS key": r"AKIA[0-9A-Z]{16}",
    "Slack token": r"xox[baprs]-[A-Za-z0-9-]{10,}",
    "private key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "JWT": r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
    "generic secret": r"(?i)(api[_-]?key|secret|passwd|password|token)\s*[:=]\s*[\"'][^\"'\s]{12,}[\"']",
}

FORBIDDEN_SUFFIXES = {
    ".edf": "raw EEG recording (ODC-By data must not be redistributed)",
    ".npz": "trained model derived from the dataset",
    ".env": "environment file",
    ".pem": "certificate/key",
    ".pfx": "certificate/key",
    ".key": "private key",
    ".pyc": "compiled Python cache",
    ".pyo": "compiled Python cache",
    ".log": "log file",
}
FORBIDDEN_PATH_PARTS = [
    "node_modules/", "src-tauri/target/", "__pycache__/", ".backup/",
    ".eval/", ".eval2/", "data/eegmmidb/", "data/models/", ".git/",
    ".webview2-profile/", ".tmp/",
]


def git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=REPO, capture_output=True, text=True, check=True
    ).stdout


def staged_files() -> list[str]:
    """Files Git would commit, respecting .gitignore."""
    out = git("status", "--porcelain", "--untracked-files=all")
    paths = []
    for line in out.splitlines():
        if not line.strip():
            continue
        path = line[3:].strip().strip('"')
        # Handle renames "old -> new".
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        paths.append(path)
    return sorted(set(paths))


def main() -> int:
    print("=" * 72)
    print("P2 — PRE-COMMIT SECURITY AUDIT")
    print("=" * 72)

    files = staged_files()
    print(f"files Git would commit: {len(files)}\n")

    problems: list[str] = []
    total_bytes = 0

    # ---- forbidden paths / suffixes
    for rel in files:
        p = REPO / rel
        for part in FORBIDDEN_PATH_PARTS:
            if part in rel.replace("\\", "/"):
                problems.append(f"FORBIDDEN PATH: {rel} (contains {part})")
        suffix = p.suffix.lower()
        if suffix in FORBIDDEN_SUFFIXES:
            problems.append(f"FORBIDDEN FILE: {rel} — {FORBIDDEN_SUFFIXES[suffix]}")
        if p.exists():
            total_bytes += p.stat().st_size

    # ---- content scan (text files only)
    scanned = 0
    for rel in files:
        p = REPO / rel
        if not p.exists() or p.is_dir():
            continue
        if p.suffix.lower() in {".glb", ".png", ".jpg", ".gif", ".ico", ".webp", ".woff", ".woff2"}:
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        scanned += 1
        for name, pattern in CRITICAL_PATTERNS.items():
            for m in re.finditer(pattern, text):
                snippet = m.group(0)
                if re.search(r"(?i)your[_-]?|example|placeholder|xxx|\*\*\*|<[^>]+>|\.\.\.", snippet):
                    continue
                problems.append(f"SECRET ({name}) in {rel}: {snippet[:40]}")

    # ---- 190 MB dataset must be absent from the commit set
    edf = [f for f in files if f.lower().endswith(".edf")]
    if edf:
        problems.append(f"{len(edf)} EDF files would be committed")

    # ---- summary by top-level directory
    groups: dict[str, int] = {}
    for rel in files:
        top = rel.split("/")[0] if "/" in rel else "(root)"
        groups[top] = groups.get(top, 0) + 1

    print("=== commit set by top-level path ===")
    for name, count in sorted(groups.items(), key=lambda kv: -kv[1]):
        print(f"  {name:<28} {count:>4} files")

    print(f"\n=== totals ===")
    print(f"  files        : {len(files)}")
    print(f"  size         : {total_bytes / 1024 / 1024:.2f} MB")
    print(f"  scanned text : {scanned}")

    print(f"\n=== problems: {len(problems)} ===")
    if problems:
        for p in problems[:40]:
            print(f"  {p}")
    else:
        print("  none")

    # ---- largest committed files (sanity check)
    sized = []
    for rel in files:
        p = REPO / rel
        if p.exists() and p.is_file():
            sized.append((p.stat().st_size, rel))
    sized.sort(reverse=True)
    print("\n=== largest files in commit ===")
    for size, rel in sized[:8]:
        print(f"  {size / 1024:>10.1f} KB  {rel}")

    out = REPO / "release" / "final" / "p2-precommit-audit.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(
            {
                "generatedAt": datetime.now().isoformat(),
                "fileCount": len(files),
                "totalBytes": total_bytes,
                "filesByGroup": groups,
                "problems": problems,
                "verdict": "PASS" if not problems else "BLOCKED",
                "files": files,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print(f"\nverdict: {'PASS' if not problems else 'BLOCKED'}")
    print(f"written: {out}")
    return 0 if not problems else 1


if __name__ == "__main__":
    raise SystemExit(main())
