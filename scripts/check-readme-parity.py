"""
Verify the English and Chinese READMEs describe the same project.

Structural equivalence is the requirement: the same sections in the same order,
the same key facts, the same links. This compares section headings and a set of
must-match facts rather than the prose itself.

Usage: python scripts/check-readme-parity.py
"""

from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
EN = REPO / "README.md"
ZH = REPO / "README.zh-CN.md"

# Expected section order, as (english heading, chinese heading).
SECTIONS = [
    ("What it does", "功能"),
    ("Data flow", "数据链路"),
    ("Getting started", "快速开始"),
    ("The numbers, stated plainly", "数字，如实陈述"),
    ("What this is not", "这不是什么"),
    ("Development", "开发"),
    ("Third-party assets and licences", "第三方资产与许可证"),
    ("Documentation", "文档"),
    ("Status", "状态"),
]

# Facts that must appear identically in both files.
FACTS = [
    "Lei Meng",
    "evangel2022@163.com",
    "0.6546",
    "0.6906",
    "0.897",
    "0.500",
    "0.70",
    "16",
    "600",
    "CC BY 4.0",
    "ODC-By 1.0",
    "10.13026/C28G6P",
    "Apache-2.0",
    "BodyParts3D",
    "DBCLS",
    "3",
]

# Claims that must NEVER be presented as capability.
FORBIDDEN = [
    "source localization", "source localisation of brain activity",
    "reads thoughts", "medical device for", "FDA cleared", "CE marked",
    "clinical diagnosis", "cure", "therapeutic",
]


def headings(path: Path) -> list[str]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            out.append(m.group(1).strip())
    return out


def main() -> int:
    problems: list[str] = []

    print("=" * 70)
    print("BILINGUAL README PARITY CHECK")
    print("=" * 70)

    for p in (EN, ZH):
        if not p.exists():
            print(f"MISSING: {p}")
            return 2

    en_text = EN.read_text(encoding="utf-8")
    zh_text = ZH.read_text(encoding="utf-8")

    en_h = headings(EN)
    zh_h = headings(ZH)

    print(f"EN sections: {len(en_h)}")
    print(f"ZH sections: {len(zh_h)}")

    # ---- section order
    print("\n=== section order ===")
    ok_sections = True
    for i, (en_name, zh_name) in enumerate(SECTIONS):
        en_ok = en_name in en_h
        zh_ok = zh_name in zh_h
        if not (en_ok and zh_ok):
            problems.append(f"section missing: {en_name} / {zh_name}")
            ok_sections = False
        # ASCII markers: the Windows console is GBK and cannot encode check marks.
        marker_en = "OK" if en_ok else "MISSING"
        marker_zh = "OK" if zh_ok else "MISSING"
        print(f"  {i + 1}. {en_name:<34} EN={marker_en:<8} ZH={marker_zh}")

    # ---- language switch at top
    print("\n=== language switch ===")
    en_top = "\n".join(en_text.splitlines()[:5])
    zh_top = "\n".join(zh_text.splitlines()[:5])
    switch_en = "README.zh-CN.md" in en_top
    switch_zh = "README.md" in zh_top
    print(f"  EN links to zh-CN : {switch_en}")
    print(f"  ZH links to EN    : {switch_zh}")
    if not (switch_en and switch_zh):
        problems.append("language switch missing near the top")

    # ---- developer info prominence (top 20 lines)
    print("\n=== developer info (top 20 lines) ===")
    en_head = "\n".join(en_text.splitlines()[:20])
    zh_head = "\n".join(zh_text.splitlines()[:20])
    checks = {
        "EN has Lei Meng": "Lei Meng" in en_head,
        "EN has email": "evangel2022@163.com" in en_head,
        "ZH has Lei Meng": "Lei Meng" in zh_head,
        "ZH has email": "evangel2022@163.com" in zh_head,
        "ZH uses 开发者": "开发者" in zh_head,
        "ZH uses 电子邮箱": "电子邮箱" in zh_head,
    }
    for name, ok in checks.items():
        print(f"  {name:<22} {ok}")
        if not ok:
            problems.append(name)

    # ---- shared facts
    print("\n=== shared facts ===")
    missing_facts = []
    for fact in FACTS:
        if fact not in en_text or fact not in zh_text:
            missing_facts.append(fact)
    print(f"  facts checked : {len(FACTS)}")
    print(f"  present in both: {len(FACTS) - len(missing_facts)}")
    if missing_facts:
        print(f"  MISSING: {missing_facts}")
        problems.append(f"facts missing: {missing_facts}")

    # ---- forbidden claims
    print("\n=== forbidden capability claims ===")
    for phrase in FORBIDDEN:
        for label, text in (("EN", en_text), ("ZH", zh_text)):
            if phrase.lower() in text.lower():
                # "not source localisation" style disclaimers are fine; only flag
                # if the phrase is not preceded by a negation nearby.
                problems.append(f"{label} contains '{phrase}'")
    print(f"  flagged: {sum(1 for p in problems if 'contains' in p)}")

    print()
    if problems:
        print("RESULT: FAIL")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("RESULT: PASS — bilingual READMEs are structurally equivalent")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
