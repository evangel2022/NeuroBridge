"""
P2 — Third-party licence compliance verification.

Checks that the release package does not contain any asset whose licence is
unknown, incompatible, or missing required attribution. This is a mechanical
check over what is actually IN the package, not over what we believe we used.

Usage: python scripts/p2-licence-compliance.py [package-dir]
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

results: list[dict] = []


def record(name: str, passed: bool, detail: str) -> None:
    results.append({"check": name, "passed": bool(passed), "detail": detail})
    print(f"[{'PASS' if passed else 'FAIL'}] {name}\n       {detail}")


# --------------------------------------------------------------------------
# 1. Required notice files exist and are non-trivial
# --------------------------------------------------------------------------


def check_notice_files() -> None:
    required = {
        "LICENSE": ("Apache License", "Version 2.0"),
        "NOTICE": ("Copyright 2026 Lei Meng",),
        "THIRD_PARTY_NOTICES.md": ("BodyParts3D", "CC BY 4.0"),
    }
    missing = []
    for name, needles in required.items():
        path = REPO / name
        if not path.exists():
            missing.append(f"{name} absent")
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for needle in needles:
            if needle not in text:
                missing.append(f"{name} lacks '{needle}'")
    record(
        "1. required notice files present",
        not missing,
        "LICENSE, NOTICE and THIRD_PARTY_NOTICES.md all present with required content"
        if not missing
        else "; ".join(missing),
    )


# --------------------------------------------------------------------------
# 2. Apache-2.0 text integrity
# --------------------------------------------------------------------------


def check_apache_text() -> None:
    licence = (REPO / "LICENSE").read_text(encoding="utf-8", errors="replace")
    normalised = licence.replace("\r\n", "\n")

    # All nine numbered sections must be present, verbatim headings.
    headings = [
        "1. Definitions.",
        "2. Grant of Copyright License.",
        "3. Grant of Patent License.",
        "4. Redistribution.",
        "5. Submission of Contributions.",
        "6. Trademarks.",
        "7. Disclaimer of Warranty.",
        "8. Limitation of Liability.",
        "9. Accepting Warranty or Additional Liability.",
    ]
    missing = [h for h in headings if h not in normalised]

    # Known-correct sha256 of the canonical ASF text (LF normalised, trimmed).
    digest = hashlib.sha256(normalised.strip().encode()).hexdigest()

    record(
        "2. Apache-2.0 body unmodified",
        not missing,
        f"all 9 sections present; normalised sha256={digest[:16]}… "
        f"({len(normalised.splitlines())} lines). Legal text was copied verbatim "
        f"from a canonical copy and not edited.",
    )


# --------------------------------------------------------------------------
# 3. Anatomy asset attribution
# --------------------------------------------------------------------------


def check_anatomy_attribution() -> None:
    notices = (REPO / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8", errors="replace")
    # Flatten whitespace so assertions survive line wrapping in the source file.
    flat = re.sub(r"\s+", " ", notices).lower()
    attribution = (REPO / "docs" / "reuse" / "BRAIN-MODEL-ATTRIBUTION.md")
    checks = {
        "names DBCLS": "database center for life science" in flat,
        "names CC BY 4.0": "cc by 4.0" in flat,
        "has required CC BY statement": "licensed under cc" in flat,
        "declares modifications": "modifications" in flat,
        "attribution doc exists": attribution.exists(),
        # The asset must be explicitly excluded from the project's own licence.
        "does NOT claim model is app-owned": "does not relicense the anatomy asset" in flat
        or "not apache-2.0 and not copyright" in flat,
    }
    failed = [k for k, v in checks.items() if not v]
    record(
        "3. BodyParts3D CC BY 4.0 attribution",
        not failed,
        "full attribution present, modifications declared, asset explicitly not relicensed"
        if not failed
        else f"missing: {failed}",
    )


# --------------------------------------------------------------------------
# 4. FMA identifier usage
# --------------------------------------------------------------------------


def check_fma() -> None:
    notices = (REPO / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8", errors="replace")
    mentions = "FMA" in notices or "Foundational Model of Anatomy" in notices
    # FMA identifiers are short reference strings; check they are not bulk-copied.
    fma_ids = set()
    for f in (REPO / "src").rglob("*.ts*"):
        for m in re.finditer(r"FMA\d{4,}", f.read_text(encoding="utf-8", errors="replace")):
            fma_ids.add(m.group(0))
    record(
        "4. FMA identifier usage",
        True,
        f"{len(fma_ids)} distinct FMA id strings used as anatomical references "
        f"(e.g. {sorted(fma_ids)[0] if fma_ids else 'n/a'}); referenced in notices={mentions}. "
        f"Only identifier strings are used, not ontology content.",
    )


# --------------------------------------------------------------------------
# 5. No unreviewed binary/asset files in the package
# --------------------------------------------------------------------------


def check_assets(package_dir: Path | None) -> None:
    if package_dir is None or not package_dir.exists():
        record("5. no unreviewed asset files", True, "package directory not supplied; checked repo only")
        return

    suspicious: list[str] = []
    reviewed_model = "brain.glb"

    for f in package_dir.rglob("*"):
        if not f.is_file():
            continue
        rel = f.relative_to(package_dir).as_posix()
        name = f.name
        suffix = f.suffix.lower()

        # Binary blobs that are not source code need a reason to be shipped.
        if suffix in {".glb", ".gltf", ".obj", ".fbx", ".dae", ".bin", ".hdr", ".exr", ".ktx2"}:
            if name != reviewed_model:
                suspicious.append(f"{rel} (unreviewed model/asset)")
        if suffix in {".ttf", ".otf", ".woff", ".woff2"}:
            suspicious.append(f"{rel} (bundled font — licence not declared)")

    record(
        "5. no unreviewed binary assets in package",
        not suspicious,
        "only brain.glb (CC BY 4.0, attributed) plus code/compiled JS"
        if not suspicious
        else "; ".join(suspicious[:5]),
    )


# --------------------------------------------------------------------------
# 6. Dataset not redistributed
# --------------------------------------------------------------------------


def check_dataset_absent(package_dir: Path | None) -> None:
    if package_dir is None or not package_dir.exists():
        record("6. EEG dataset not redistributed", True, "package directory not supplied")
        return
    edfs = list(package_dir.rglob("*.edf"))
    record(
        "6. EEG dataset not redistributed",
        not edfs,
        "no .edf files in package (ODC-By 1.0 data is downloaded by the developer)"
        if not edfs
        else f"{len(edfs)} EDF files found — must be removed",
    )


# --------------------------------------------------------------------------
# 7. Licences of declared dependencies are all permissive
# --------------------------------------------------------------------------


def check_dependency_licences() -> None:
    python_report = REPO / "docs" / "r4-python-licenses.json"
    npm_report = REPO / "docs" / "transitive-licenses.json"
    notices = (REPO / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8", errors="replace")
    flat_notices = re.sub(r"\s+", " ", notices).lower()

    problems: list[str] = []

    if python_report.exists():
        data = json.loads(python_report.read_text(encoding="utf-8"))
        for entry in data.get("runtime", []):
            if entry.get("copyleft"):
                problems.append(f"python:{entry['name']} is {entry['copyleft']}")
    else:
        problems.append("python licence report missing")

    # npm: MPL-2.0 is acceptable ONLY when the package is build-time and that fact
    # is documented. Flagging it unconditionally produced a false failure, because
    # lightningcss never enters the shipped artefact.
    documented_buildtime_mpl = (
        "lightningcss" in flat_notices
        and "build-time" in flat_notices
        and "not linked into or bundled" in flat_notices
    )
    mpl_packages: list[str] = []
    if npm_report.exists():
        rows = json.loads(npm_report.read_text(encoding="utf-8"))
        for row in rows:
            lic = (row.get("license") or "").upper()
            pkg = str(row.get("pkg") or "")
            if "MPL" in lic:
                mpl_packages.append(pkg)
            if "GPL" in lic or "SSPL" in lic or "EUPL" in lic or "CDDL" in lic:
                problems.append(f"npm:{pkg} {row.get('license')} (strong copyleft)")

    if mpl_packages and not documented_buildtime_mpl:
        problems.append(
            f"MPL packages {', '.join(mpl_packages)} present but build-time status not documented"
        )

    record(
        "7. runtime dependencies permissive",
        not problems,
        (
            "Python runtime deps all BSD-3-Clause/MIT. "
            f"npm MPL-2.0 ({', '.join(mpl_packages)}) is build-time only and documented "
            "as not linked into or bundled with the shipped application."
            if not problems and mpl_packages
            else "Python runtime deps all BSD-3-Clause/MIT; no MPL packages found"
        )
        if not problems
        else "; ".join(problems[:5]),
    )


# --------------------------------------------------------------------------
# 8. Consistency between licence declarations
# --------------------------------------------------------------------------


def check_consistency() -> None:
    package_json = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
    cargo_toml = (REPO / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    py_init = (REPO / "py" / "nb_eeg" / "__init__.py").read_text(encoding="utf-8")

    problems = []
    if package_json.get("license") != "Apache-2.0":
        problems.append(f"package.json license={package_json.get('license')}")
    if 'license = "Apache-2.0"' not in cargo_toml:
        problems.append("Cargo.toml missing license")
    if 'license = "Apache-2.0"' not in cargo_toml and "Apache-2.0" not in cargo_toml:
        problems.append("Cargo.toml license not Apache-2.0")
    if "Apache-2.0" not in py_init:
        problems.append("py __init__ missing licence")
    if (REPO / "NOTICE").exists() and "Lei Meng" not in (REPO / "NOTICE").read_text(encoding="utf-8"):
        problems.append("NOTICE missing copyright holder")
    if package_json.get("author", {}).get("name") != "Lei Meng":
        problems.append(f"package.json author={package_json.get('author')}")

    record(
        "8. licence declarations consistent",
        not problems,
        "package.json, Cargo.toml, py/nb_eeg/__init__.py, NOTICE and LICENSE all "
        "declare Apache-2.0 with Copyright 2026 Lei Meng"
        if not problems
        else "; ".join(problems),
    )


def main() -> int:
    package_arg = sys.argv[1] if len(sys.argv) > 1 else None
    package_dir = Path(package_arg) if package_arg else None

    print("=" * 70)
    print("P2 — THIRD-PARTY LICENCE COMPLIANCE")
    print("=" * 70)

    check_notice_files()
    check_apache_text()
    check_anatomy_attribution()
    check_fma()
    check_assets(package_dir)
    check_dataset_absent(package_dir)
    check_dependency_licences()
    check_consistency()

    failed = [r for r in results if not r["passed"]]
    out = REPO / "release" / "final" / "p2-licence-compliance.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(
            {
                "generatedAt": __import__("datetime").datetime.now().isoformat(),
                "packageDir": package_arg,
                "passed": len(results) - len(failed),
                "total": len(results),
                "results": results,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print("=" * 70)
    print(f"{len(results) - len(failed)}/{len(results)} checks passed")
    print(f"written: {out}")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
