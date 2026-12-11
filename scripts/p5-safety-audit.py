"""
P5 — Open-source release safety audit.

Scans the files that will be published for credentials, private keys, machine
paths, personal data, dangerous setup operations, outbound network calls and
user-data storage. Read-only; writes only the report.

Rewritten in Python after a PowerShell version timed out: applying ~20 regexes
per file across a few hundred files is dramatically faster here.

Usage: python scripts/p5-safety-audit.py
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

SKIP_DIRS = {
    "node_modules", "target", "dist", ".git", ".backup", ".eval", ".eval2",
    ".pytest_cache", "release", ".tmp", ".cargo-tools",
}
SKIP_SUFFIXES = {
    ".edf", ".npz", ".glb", ".png", ".jpg", ".ico", ".exe", ".dll", ".zip",
    ".pdb", ".bin", ".woff", ".woff2", ".ttf", ".otf", ".map",
}
MAX_BYTES = 4 * 1024 * 1024

findings: list[dict] = []


def add(category: str, severity: str, path: str, message: str) -> None:
    findings.append({"category": category, "severity": severity, "path": path, "message": message})


def iter_files() -> list[Path]:
    out: list[Path] = []
    for root, dirs, files in os.walk(REPO):
        rel_root = Path(root).relative_to(REPO)
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not (rel_root / d).as_posix().startswith("release/")]
        for name in files:
            p = Path(root) / name
            if p.suffix.lower() in SKIP_SUFFIXES:
                continue
            try:
                if p.stat().st_size > MAX_BYTES:
                    continue
            except OSError:
                continue
            out.append(p)
    return out


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


SECRET_PATTERNS = {
    "OpenAI-style key": r"sk-[A-Za-z0-9]{20,}",
    "GitHub token": r"gh[pousr]_[A-Za-z0-9]{20,}",
    "AWS access key": r"AKIA[0-9A-Z]{16}",
    "Slack token": r"xox[baprs]-[A-Za-z0-9-]{10,}",
    "Private key block": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "JWT": r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
    "Generic secret assignment": r"(?i)(api[_-]?key|secret|passwd|password|token)\s*[:=]\s*[\"'][^\"'\s]{8,}[\"']",
}
PLACEHOLDER = re.compile(r"(?i)your[_-]?|example|placeholder|xxx|\*\*\*|<[^>]+>|\.\.\.|change[_-]?me")

MACHINE_PATH = re.compile(r"[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+")
PROJECT_PATH = re.compile(r"[A-Za-z]:\\\\?(AI-Apps|Projects|dev|work|code)\\\\?[A-Za-z0-9._-]+")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
EMAIL_ALLOW = re.compile(
    r"(?i)noreply@|example\.com|@users\.noreply|@tauri|@anthropic|@deepseek|@openai|@modelcontext|@apache|@w3\.org"
)
# Image-scale filenames such as 128x128@2x.png match the email pattern but are
# not addresses. Exclude anything that is clearly a path or asset name.
NOT_EMAIL = re.compile(r"(?i)\.(png|jpg|jpeg|svg|ico|webp|glb|json|txt|md)$|^\d+x\d+@")

# The audit script itself contains the regexes it searches for, which would make
# it always report matches against itself.
SELF_PATH = "scripts/p5-safety-audit.py"

DANGEROUS = {
    "self-elevation": r"(?i)Start-Process.*-Verb\s+RunAs|runas\.exe|sudo\s",
    "registry modification": r"(?i)reg\s+add|Set-ItemProperty.*HKLM|New-ItemProperty.*HKLM",
    "system dir write": r"(?i)Copy-Item.*C:\\Windows|Set-Content\s+C:\\Windows",
    "firewall change": r"(?i)netsh\s+advfirewall|Set-NetFirewallRule",
    "silent installer": r"(?i)/verysilent|/silent",
    "auto pip install": r"(?i)\bpip\s+install\b",
    "auto npm install": r"(?i)\bnpm\s+install\b",
    "scheduled task": r"(?i)schtasks|Register-ScheduledTask",
    "disable defender": r"(?i)Set-MpPreference|DisableRealtimeMonitoring",
}

NETWORK = {
    "fetch/HTTP in app code": r"""(?ix)\bfetch\s*\(\s*["'`]https?://|reqwest|ureq::""",
    "XMLHttpRequest": r"XMLHttpRequest",
    "WebSocket": r"(?i)new\s+WebSocket\s*\(",
    "python network": r"(?i)^\s*(import\s+requests|from\s+urllib|import\s+urllib)|requests\.get|urlopen",
}

STORAGE = re.compile(r"(?i)localStorage|sessionStorage|indexedDB|app_local_data_dir|appDataDir|webview2-profile")

SCRIPT_SUFFIXES = {".ps1", ".psm1", ".bat", ".cmd", ".sh"}
CODE_SUFFIXES = {".ts", ".tsx", ".js", ".cjs", ".mjs", ".rs", ".py", ".ps1"}


def main() -> int:
    print("=" * 70)
    print("P5 — OPEN-SOURCE RELEASE SAFETY AUDIT")
    print("=" * 70)

    files = iter_files()
    print(f"scanning {len(files)} text files ...\n")

    storage_refs: set[str] = set()

    for path in files:
        rel = path.relative_to(REPO).as_posix()
        text = read(path)
        if not text:
            continue

        # ---- secrets
        for name, pattern in SECRET_PATTERNS.items():
            for m in re.finditer(pattern, text):
                snippet = m.group(0)
                if PLACEHOLDER.search(snippet):
                    continue
                add("secret", "critical", rel, f"{name} — {snippet[:40]}")

        # ---- machine paths
        for m in MACHINE_PATH.finditer(text):
            add("machine-path", "medium", rel, f"absolute user path: {m.group(0)}")
        for m in PROJECT_PATH.finditer(text):
            add("machine-path", "medium", rel, f"absolute project path: {m.group(0)}")

        # ---- email
        for m in EMAIL.finditer(text):
            candidate = m.group(0)
            if EMAIL_ALLOW.search(candidate) or NOT_EMAIL.search(candidate):
                continue
            add("personal-data", "medium", rel, f"email address: {candidate}")

        suffix = path.suffix.lower()

        # ---- dangerous script operations
        if suffix in SCRIPT_SUFFIXES:
            for name, pattern in DANGEROUS.items():
                for m in re.finditer(pattern, text):
                    line_no = text[: m.start()].count("\n") + 1
                    add("dangerous-script", "high", rel, f"{name} (line {line_no}) — {m.group(0).strip()[:50]}")

        # ---- network + storage, app code only.
        # The audit script is skipped here because it necessarily contains the
        # very patterns being searched for.
        if suffix in CODE_SUFFIXES and rel != SELF_PATH:
            for name, pattern in NETWORK.items():
                for m in re.finditer(pattern, text, re.MULTILINE):
                    line_no = text[: m.start()].count("\n") + 1
                    value = m.group(0).strip()[:50]
                    add("network", "info", rel, f"{name} (line {line_no}) — {value}")
            for m in STORAGE.finditer(text):
                storage_refs.add(f"{rel} : {m.group(0)}")

    # ---- standalone credential files anywhere in the tree
    for root, dirs, names in os.walk(REPO):
        rel_root = Path(root).relative_to(REPO).as_posix()
        if rel_root.startswith("node_modules") or "/target" in rel_root or rel_root.startswith("target"):
            dirs[:] = []
            continue
        for name in names:
            if name in {".env"} or name.startswith(".env.") or name.endswith((".pem", ".pfx", ".key")) or name.startswith("id_rsa"):
                add("credential-file", "critical", f"{rel_root}/{name}", "credential/key file present")

    # ------------------------------------------------------------- report
    by_cat: dict[str, int] = {}
    for f in findings:
        by_cat[f["category"]] = by_cat.get(f["category"], 0) + 1

    critical = [f for f in findings if f["severity"] == "critical"]
    high = [f for f in findings if f["severity"] == "high"]

    print("=== findings by category ===")
    if not by_cat:
        print("  none")
    for cat, count in sorted(by_cat.items()):
        print(f"  {cat}: {count}")

    print("\n=== critical / high ===")
    severe = critical + high
    if not severe:
        print("  none")
    else:
        for f in severe[:30]:
            print(f"  [{f['severity']}] {f['category']} {f['path']}: {f['message']}")

    print(f"\n=== user-data storage references: {len(storage_refs)} ===")
    for s in sorted(storage_refs)[:12]:
        print(f"  {s}")

    verdict = (
        "BLOCKED - secrets found"
        if critical
        else ("REVIEW REQUIRED" if high else "PASS")
    )

    out = REPO / "release" / "final" / "p5-safety-audit.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(
            {
                "generatedAt": datetime.now().isoformat(),
                "scannedFiles": len(files),
                "totalFindings": len(findings),
                "critical": len(critical),
                "high": len(high),
                "byCategory": by_cat,
                "userDataStorage": sorted(storage_refs),
                "findings": findings,
                "verdict": verdict,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print(f"\nverdict: {verdict}")
    print(f"written: {out}")
    return 0 if not critical and not high else 1


if __name__ == "__main__":
    raise SystemExit(main())
