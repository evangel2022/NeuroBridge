"""
NeuroBridge environment diagnostic.

Run this before anything else to see whether this machine can run the NeuroBridge
Studio desktop app, and exactly what is missing if not.

It performs ONLY read-only checks. It never installs anything, never modifies the
system, and never writes outside its own stdout + an optional --json file.

    python scripts/doctor.py
    python scripts/doctor.py --json

Exit codes: 0 = ready, 1 = ready with warnings, 2 = blocking problem.
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# Minimum versions the pipeline was developed and verified against.
REQUIRED_PYTHON = (3, 9)
RECOMMENDED_PYTHON = (3, 11)
PACKAGES = {
    "numpy": {"min": (1, 21), "why": "array maths for every DSP step"},
    "scipy": {"min": (1, 10), "why": "Butterworth/notch filters, Welch PSD"},
    "sklearn": {"min": (1, 2), "why": "CSP + LDA classifier and metrics", "module": "sklearn"},
    "pyedflib": {"min": (0, 1), "why": "reads the EDF/EDF+ recordings", "module": "pyedflib"},
}
OPTIONAL = {
    "pytest": "only needed to run the automated test suite",
}

results: list[dict] = []
blocking: list[str] = []
warnings: list[str] = []


def add(check: str, status: str, detail: str, fix: str = "") -> None:
    results.append({"check": check, "status": status, "detail": detail, "fix": fix})
    icon = {"ok": "OK  ", "warn": "WARN", "fail": "FAIL", "skip": "SKIP"}[status]
    print(f"[{icon}] {check}: {detail}")
    if status == "fail":
        blocking.append(check)
        if fix:
            print(f"        fix: {fix}")
    elif status == "warn":
        warnings.append(check)
        if fix:
            print(f"        note: {fix}")


def parse_version(text: str) -> tuple[int, ...]:
    digits: list[int] = []
    for part in text.split("."):
        num = "".join(ch for ch in part if ch.isdigit())
        if not num:
            break
        digits.append(int(num))
    return tuple(digits)


def check_python() -> None:
    version = sys.version_info
    text = f"{version.major}.{version.minor}.{version.micro} ({platform.architecture()[0]})"
    if (version.major, version.minor) < REQUIRED_PYTHON:
        add(
            "Python version",
            "fail",
            text + f" — need >= {REQUIRED_PYTHON[0]}.{REQUIRED_PYTHON[1]}",
            "Install Python 3.11 or newer from https://www.python.org/downloads/",
        )
    elif (version.major, version.minor) < RECOMMENDED_PYTHON:
        add("Python version", "warn", text + " — works, but 3.11+ is recommended")
    else:
        add("Python version", "ok", text)
    add("Python executable", "ok", sys.executable)


def check_packages() -> None:
    for name, meta in PACKAGES.items():
        module_name = meta.get("module", name)
        try:
            module = importlib.import_module(module_name)
            raw = getattr(module, "__version__", "0")
            version = parse_version(raw)
            minimum = meta["min"]
            if len(version) >= 2 and version[:2] < minimum:
                add(
                    f"package: {name}",
                    "warn",
                    f"{raw} — below the tested minimum {minimum[0]}.{minimum[1]} ({meta['why']})",
                    f"python -m pip install --upgrade {name}",
                )
            else:
                add(f"package: {name}", "ok", f"{raw} — {meta['why']}")
        except ImportError:
            add(
                f"package: {name}",
                "fail",
                f"not installed — required for {meta['why']}",
                "python -m pip install -r requirements.txt",
            )

    for name, why in OPTIONAL.items():
        try:
            module = importlib.import_module(name)
            add(f"optional: {name}", "ok", f"{getattr(module, '__version__', '?')} — {why}")
        except ImportError:
            add(f"optional: {name}", "skip", f"not installed — {why}")


def check_os() -> None:
    if sys.platform != "win32":
        add(
            "Operating system",
            "warn",
            f"{platform.system()} — the desktop app is currently built and verified for Windows 11 only",
        )
        return
    release = platform.version()
    build = int(release.split(".")[2]) if release.count(".") >= 2 else 0
    if build >= 22000:
        add("Operating system", "ok", f"Windows 11 (build {build})")
    else:
        add("Operating system", "warn", f"Windows build {build} — Windows 11 (build 22000+) is the verified target")


def check_webview2() -> None:
    if sys.platform != "win32":
        add("WebView2 runtime", "skip", "not applicable on this platform")
        return
    keys = [
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"HKCU\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    ]
    for key in keys:
        try:
            out = subprocess.run(
                ["reg", "query", key, "/v", "pv"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            if out.returncode == 0 and "pv" in out.stdout:
                line = [l for l in out.stdout.splitlines() if "pv" in l][0]
                version = line.split()[-1]
                add("WebView2 runtime", "ok", f"version {version}")
                return
        except (OSError, subprocess.SubprocessError):
            continue
    add(
        "WebView2 runtime",
        "fail",
        "not detected — the Tauri desktop window cannot render without it",
        "Install the Microsoft Edge WebView2 Evergreen Runtime from "
        "https://developer.microsoft.com/microsoft-edge/webview2/ (a normal user install; do not disable system features)",
    )


def check_release_binary() -> None:
    exe = REPO / "src-tauri" / "target" / "release" / "neurobridge-studio.exe"
    if exe.exists():
        add("Desktop binary", "ok", f"{exe.relative_to(REPO)} ({exe.stat().st_size / 1024 / 1024:.1f} MB)")
    else:
        add(
            "Desktop binary",
            "warn",
            "not built yet",
            "npm install && npm run tauri:build (requires Rust + MSVC build tools)",
        )

    # Dev toolchain, only needed to build from source.
    for tool, why in (("node", "build the UI"), ("cargo", "build the Rust shell")):
        path = shutil.which(tool)
        if path:
            try:
                ver = subprocess.run([tool, "--version"], capture_output=True, text=True, timeout=15).stdout.strip()
            except (OSError, subprocess.SubprocessError):
                ver = "unknown version"
            add(f"toolchain: {tool}", "ok", f"{ver} — {why}")
        else:
            add(f"toolchain: {tool}", "skip", f"not on PATH — only needed to {why}")


def check_dataset() -> None:
    root = REPO / "data" / "eegmmidb"
    edfs = list(root.glob("S*/*.edf")) if root.exists() else []
    if edfs:
        subjects = sorted({p.parent.name for p in edfs})
        total = sum(p.stat().st_size for p in edfs) / 1024 / 1024
        add("EEG dataset", "ok", f"{len(edfs)} EDF files, {len(subjects)} subjects, {total:.0f} MB")
    else:
        add(
            "EEG dataset",
            "warn",
            "no recordings found — the app still runs on its synthetic generator",
            "python scripts/fetch_eegmmidb.py  (see DATASET.md)",
        )

    models = list((REPO / "data" / "models").glob("*.npz")) if (REPO / "data" / "models").exists() else []
    if models:
        add("Trained models", "ok", f"{len(models)} subject models")
    else:
        add(
            "Trained models",
            "warn",
            "none found — BCI classification will be unavailable until they are trained",
            "python -m nb_eeg.experiment  (from the py/ directory)",
        )


def check_imports() -> None:
    """The sidecar must be importable exactly as the Rust bridge launches it."""
    try:
        sys.path.insert(0, str(REPO / "py"))
        from nb_eeg import service  # noqa: F401

        add("EEG sidecar module", "ok", "nb_eeg.service imports cleanly")
    except Exception as error:  # noqa: BLE001
        add("EEG sidecar module", "fail", f"cannot import nb_eeg.service: {error}",
            "run from the repository root and ensure dependencies are installed")


def check_env_var() -> None:
    explicit = os.environ.get("NEUROBRIDGE_PYTHON")
    if explicit:
        if Path(explicit).exists():
            add("NEUROBRIDGE_PYTHON", "ok", explicit)
        else:
            add("NEUROBRIDGE_PYTHON", "warn", f"set but not found: {explicit}",
                "point it at a python.exe that has the dependencies, or unset it")
    else:
        add(
            "NEUROBRIDGE_PYTHON",
            "skip",
            "not set — the app will search the DSH runtime, then python/py on PATH",
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check whether this machine can run NeuroBridge Studio.")
    parser.add_argument("--json", action="store_true", help="emit machine-readable JSON")
    args = parser.parse_args(argv)

    print("=" * 68)
    print("NeuroBridge Studio — environment diagnostic")
    print("=" * 68)

    checks = [
        check_python,
        check_os,
        check_webview2,
        check_packages,
        check_imports,
        check_release_binary,
        check_dataset,
        check_env_var,
    ]
    for check in checks:
        try:
            check()
        except Exception as error:  # noqa: BLE001 - a diagnostic must never crash
            add(check.__name__, "warn", f"check raised: {error}")

    print("=" * 68)
    if blocking:
        print(f"RESULT: NOT READY — {len(blocking)} blocking problem(s): {', '.join(blocking)}")
        verdict = "not-ready"
    elif warnings:
        print(f"RESULT: READY WITH WARNINGS — {len(warnings)}: {', '.join(warnings)}")
        verdict = "ready-with-warnings"
    else:
        print("RESULT: READY — everything the app needs is present.")
        verdict = "ready"
    print("=" * 68)

    if args.json:
        print(
            json.dumps(
                {"verdict": verdict, "blocking": blocking, "warnings": warnings, "checks": results},
                indent=2,
            )
        )
    return {"ready": 0, "ready-with-warnings": 1, "not-ready": 2}[verdict]


if __name__ == "__main__":
    raise SystemExit(main())
