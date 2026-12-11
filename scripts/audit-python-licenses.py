"""Audit Python dependency licences for the release package.

Read-only. Prints SPDX-ish licence identifiers and the classifier tags that
`importlib.metadata` reports, so the release review can cite actual package
metadata rather than guessed licence names.
"""

from __future__ import annotations

import importlib.metadata as md
import json
import sys

# Packages the app actually imports at runtime, plus those the test tooling needs.
RUNTIME = ["numpy", "scipy", "scikit-learn", "pyedflib", "joblib", "threadpoolctl"]
DEV = ["pytest"]

# Licences that would block redistribution in a permissively licensed project.
COPYLEFT = ("AGPL", "GPL", "SSPL", "EUPL", "OSL", "CPAL")


def describe(name: str) -> dict:
    try:
        dist = md.metadata(name)
        version = md.version(name)
    except md.PackageNotFoundError:
        return {"name": name, "installed": False}

    license_expr = dist.get("License-Expression") or ""
    license_field = dist.get("License") or ""
    classifiers = [c for c in (dist.get_all("Classifier") or []) if c.startswith("License")]

    # Prefer the SPDX expression, then classifier tags, then the free-text field.
    candidates = []
    if license_expr:
        candidates.append(license_expr.strip())
    for c in classifiers:
        candidates.append(c.replace("License ::", "").strip())
    if license_field and not license_field.startswith("Copyright"):
        candidates.append(license_field.strip()[:80])

    blob = " ".join(candidates).upper()
    copyleft = next((c for c in COPYLEFT if c in blob), None)

    return {
        "name": name,
        "installed": True,
        "version": version,
        "licenseExpression": license_expr or None,
        "classifiers": classifiers,
        "copyleft": copyleft,
        "homepage": dist.get("Home-page") or dist.get("Project-URL") or None,
    }


def main() -> int:
    report = {
        "python": sys.version.split()[0],
        "runtime": [describe(p) for p in RUNTIME],
        "dev": [describe(p) for p in DEV],
    }

    print(f"Python {report['python']}\n")
    print(f"{'package':16} {'version':10} {'licence (from metadata)':45} copyleft")
    print("-" * 88)
    problems = []
    for entry in report["runtime"] + report["dev"]:
        if not entry["installed"]:
            print(f"{entry['name']:16} {'-':10} NOT INSTALLED")
            continue
        label = entry["licenseExpression"] or (entry["classifiers"][0] if entry["classifiers"] else "(none declared)")
        flag = entry["copyleft"] or ""
        print(f"{entry['name']:16} {entry['version']:10} {label[:45]:45} {flag}")
        if entry["copyleft"]:
            problems.append(f"{entry['name']} is {entry['copyleft']}")

    print()
    if problems:
        print("BLOCKING LICENCE ISSUES:")
        for p in problems:
            print("  -", p)
    else:
        print("No copyleft licence detected among runtime dependencies.")

    with open("docs/r4-python-licenses.json", "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)
    print("\nwritten: docs/r4-python-licenses.json")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
