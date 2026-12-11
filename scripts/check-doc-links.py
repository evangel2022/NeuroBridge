"""
Verify that every relative link in the public documentation resolves.

Internal milestone reports have been moved out of the repository, so a copied
README must not point at a file that no longer exists. This checks all public
markdown files: relative links to local files must exist; external links are
listed for manual review.

Usage: python scripts/check-doc-links.py
"""

from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

# Root-level documentation that ships with the project.
PUBLIC_DOCS = [
    "README.md", "README.zh-CN.md", "INSTALL.md", "QUICKSTART.md",
    "DATASET.md", "BUILD.md", "SECURITY.md", "CHANGELOG.md",
    "SCIENTIFIC-LIMITATIONS.md", "EXPERIMENT-REPRODUCIBILITY.md",
    "KNOWN-LIMITATIONS.md", "THIRD_PARTY_NOTICES.md",
]

LINK = re.compile(r"\[([^\]]*)\]\(([^)\s]+)\)")
IMAGE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")


def main() -> int:
    print("=" * 70)
    print("DOCUMENTATION LINK CHECK")
    print("=" * 70)

    broken: list[str] = []
    external: set[str] = set()
    checked = 0

    targets = [REPO / d for d in PUBLIC_DOCS if (REPO / d).exists()]
    targets += sorted((REPO / "docs").rglob("*.md"))

    for md in targets:
        rel_md = md.relative_to(REPO).as_posix()
        text = md.read_text(encoding="utf-8", errors="replace")
        for pattern in (LINK, IMAGE):
            for m in pattern.finditer(text):
                target = m.group(2)
                if target.startswith(("http://", "https://", "mailto:", "#")):
                    if target.startswith(("http://", "https://")):
                        external.add(target)
                    continue
                # Strip any anchor
                target = target.split("#", 1)[0]
                if not target:
                    continue
                resolve_from = md.parent
                candidate = (resolve_from / target).resolve()
                checked += 1
                if not candidate.exists():
                    broken.append(f"{rel_md}: -> {target}")

    print(f"public docs scanned : {len(targets)}")
    print(f"relative links      : {checked}")
    print(f"external links      : {len(external)}")
    print()

    print("=== external links (manual review) ===")
    for url in sorted(external):
        print(f"  {url}")
    print()

    print(f"=== broken relative links: {len(broken)} ===")
    if broken:
        for b in broken:
            print(f"  {b}")
    else:
        print("  none")

    print()
    if broken:
        print("RESULT: FAIL")
        return 1
    print("RESULT: PASS — all relative links resolve")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
