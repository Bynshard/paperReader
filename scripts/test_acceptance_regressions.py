#!/usr/bin/env python3
"""Local regressions for the annotation-scope and BabelDOC placeholder fixes."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import pymupdf

from moonlight import reannotate

CHECKS = []


def check(name: str, cond: bool, detail: str = "") -> None:
    CHECKS.append({"name": name, "ok": bool(cond), "detail": detail})
    if not cond:
        raise AssertionError(f"{name}: {detail}")


def test_annotation_scope() -> None:
    corpus = json.loads((ROOT / "corpus/corpus.json").read_text(encoding="utf-8"))
    samples = {s["id"]: s for s in corpus["samples"]}

    def classify(sid: str, page_no: int, block_index: int, force_body: bool):
        sample = samples[sid]
        ann = next(a for a in sample["annotations"] if a["page"] == page_no)
        blocks = [dict(b) for b in ann["blocks"]]
        if force_body:
            for b in blocks:
                if b["block_index"] == block_index:
                    b["kind"] = "body"
                    b["required"] = True
                    b["reason"] = ""
        doc = pymupdf.open(sample["file"])
        try:
            out = reannotate.annotate(doc[page_no], page_no, blocks)
        finally:
            doc.close()
        return next(b for b in out if b["block_index"] == block_index)

    b11 = classify("arxiv-1706.03762", 3, 11, True)
    check("formula_tail_classified_formula_label", b11["kind"] == "formula_label" and not b11["required"], repr(b11))

    b16 = classify("arxiv-1706.03762", 3, 16, True)
    b17 = classify("arxiv-1706.03762", 3, 17, True)
    check("bottom_footnote_not_required", b16["kind"] == "footnote" and not b16["required"], repr(b16))
    check("contained_formula_continuation_not_required", b17["kind"] == "formula_label" and not b17["required"], repr(b17))

    for idx in (23, 24):
        b = classify("arxiv-2409.19256", 0, idx, True)
        check(f"front_matter_{idx}_metadata", b["kind"] == "metadata" and not b["required"], repr(b))

    b39 = classify("arxiv-2409.19256", 2, 39, True)
    check("figure_label_not_required", b39["kind"] == "figure_label" and not b39["required"], repr(b39))

    # Ordinary body prose must stay required.
    sample = samples["arxiv-1706.03762"]
    ann = next(a for a in sample["annotations"] if a["page"] == 3)
    body = next(b for b in ann["blocks"] if b.get("required") and b.get("kind") == "body" and b.get("chars", 0) > 200)
    doc = pymupdf.open(sample["file"])
    try:
        out = reannotate.annotate(doc[3], 3, [dict(b) for b in ann["blocks"]])
    finally:
        doc.close()
    kept = next(b for b in out if b["block_index"] == body["block_index"])
    check("ordinary_body_stays_required", kept["kind"] == "body" and kept["required"], repr(kept))


def test_babeldoc_placeholder_guard() -> None:
    candidates = [
        os.environ.get("BABELDOC_SITE_PACKAGES"),
        "/tmp/opencode/babeldoc-runtime/site-packages",
    ]
    site = next((Path(c) for c in candidates if c and (Path(c) / "babeldoc").is_dir()), None)
    if site is None:
        check("babeldoc_runtime_available", False, "set BABELDOC_SITE_PACKAGES to the patched 0.6.2 site-packages")
    sys.path.insert(0, str(site))
    import importlib

    mod = importlib.import_module("babeldoc.format.pdf.document_il.midend.il_translator")
    llm = importlib.import_module("babeldoc.format.pdf.document_il.midend.il_translator_llm_only")
    check("placeholder_issues_helper_present", hasattr(mod, "placeholder_issues"))
    check("llm_only_retry_present", "def _parse_translations(" in Path(llm.__file__).read_text(encoding="utf-8"))

    fp = mod.FormulaPlaceholder(7, None, "{v7}", r"\{\s*v\s*7\s*\}")

    class FakeInput:
        placeholders = [fp]

    missing = "空洞卷积的情况下需要{v4}，这会增加"
    present = "空洞卷积 {v7} 的情况下进行"
    check("missing_placeholder_detected", mod.placeholder_issues(FakeInput(), missing) == ["{v7} x0"])
    check("present_placeholder_ok", mod.placeholder_issues(FakeInput(), present) == [])
    check("duplicate_placeholder_detected", mod.placeholder_issues(FakeInput(), present + " {v7}") == ["{v7} x2"])
    restored = mod.restore_missing_placeholders(FakeInput(), missing)
    check("missing_placeholder_restored", restored.endswith("{v7}"), restored)
    dedup = mod.restore_missing_placeholders(FakeInput(), present + " {v7}")
    check("duplicate_placeholder_deduped", dedup.count("{v7}") == 1, dedup)

    # Numeric/identifier preservation around formula placeholders.
    fp1 = mod.FormulaPlaceholder(1, None, "{v1}", r"\{\s*v\s*1\s*\}")
    fp1.formula = type("F", (), {"pdf_character": list("53×∼20")})()
    fp2 = mod.FormulaPlaceholder(2, None, "{v2}", r"\{\s*v\s*2\s*\}")
    fp2.formula = type("F", (), {"pdf_character": list("57× ")})()
    fp3 = mod.FormulaPlaceholder(3, None, "{v3}", r"\{\s*v\s*3\s*\}")
    fp3.formula = type("F", (), {"pdf_character": list("02438[")})()

    class FakeNumbers:
        placeholders = [fp1, fp2]

    class FakeArxiv:
        placeholders = [fp3]

    src1 = "Our experimental results demonstrate 1.53×∼20.57× throughput improvement when"
    bad1 = "我们的实验结果表明，当{v1} {v2}"
    good1 = "我们的实验结果表明，1.{v1}.{v2}吞吐量提升"
    check("missing_numbers_detected", mod.numeric_issues(src1, FakeNumbers(), bad1) == ["1.53", "20.57"])
    check("present_numbers_ok", mod.numeric_issues(src1, FakeNumbers(), good1) == [])
    src17 = "arXiv:1506.02438 [cs.LG]"
    check("arxiv_period_change_detected", mod.numeric_issues(src17, FakeArxiv(), "arXiv:1506。{v3}cs.LG") == ["1506.02438"])
    check("arxiv_period_preserved_ok", mod.numeric_issues(src17, FakeArxiv(), "arXiv:1506.{v3}cs.LG") == [])
    check("unit_localization_allowed", mod.numeric_issues("about 4.5 million sentence pairs", FakeNumbers(), "约450万个句子对") == [])

    rp = mod.RichTextPlaceholder(
        1,
        None,
        "<style id='1'>",
        "</style>",
        r"<\s*style\s*id\s*=\s*'\s*1\s*'\s*>",
        r"<\s*\/\s*style\s*>",
    )

    class FakeRich:
        placeholders = [rp]

    check("missing_rich_text_detected", bool(mod.placeholder_issues(FakeRich(), "只有文字")))
    check("present_rich_text_ok", mod.placeholder_issues(FakeRich(), "<style id='1'>文字</style>") == [])


def main() -> int:
    test_annotation_scope()
    test_babeldoc_placeholder_guard()
    print(json.dumps({"ok": True, "checks": CHECKS}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
