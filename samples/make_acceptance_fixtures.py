"""Generate deterministic complex-layout fixtures for local acceptance.

These synthetic files exercise parser/search/range edge cases and do not
replace real-paper translation-quality review. Run:

    .venv/bin/python samples/make_acceptance_fixtures.py --out samples/generated
"""
from __future__ import annotations

import argparse
from pathlib import Path

import pymupdf


def complex_layout(out: Path) -> Path:
    doc = pymupdf.open()
    doc.set_metadata({"title": "Complex Layout Fixture: Formulas Tables Captions and Affiliations", "author": "Fixture Author"})
    page = doc.new_page(width=612, height=792)
    page.insert_text((48, 54), "Complex Layout Fixture: Formulas Tables Captions and Affiliations", fontsize=16, fontname="hebo")
    page.insert_text((48, 78), "Ada Lovelace 1, Alan Turing 2", fontsize=10, fontname="helv")
    page.insert_text((48, 92), "1 Institute for Layout Research", fontsize=9, fontname="helv")
    page.insert_text((48, 104), "2 Department of Reading Systems", fontsize=9, fontname="helv")
    page.insert_text((48, 126), "Abstract", fontsize=11, fontname="hebo")
    page.insert_textbox(pymupdf.Rect(48, 132, 564, 170),
        "This synthetic fixture carries known body, formula, table, figure caption and affiliation text for local parser checks.", fontsize=10, fontname="helv")
    # Two-column body.
    page.insert_text((48, 194), "1 Introduction", fontsize=11, fontname="hebo")
    page.insert_textbox(pymupdf.Rect(48, 202, 286, 300),
        "Left column body marker LEFTCOLUMN001. Translation must preserve reading order and column assignment in this fixture.", fontsize=10, fontname="helv")
    page.insert_textbox(pymupdf.Rect(326, 202, 564, 300),
        "Right column body marker RIGHTCOLUMN002. The narrow gutter separates independent paragraphs for mapping checks.", fontsize=10, fontname="helv")
    # Display formula + label.
    page.insert_text((196, 336), "L = -1/N sum_i log p(y_i | x_i) + lambda theta^2", fontsize=11, fontname="symb")
    page.insert_text((300, 350), "(1)", fontsize=9, fontname="cour")
    # Figure box and caption.
    page.draw_rect(pymupdf.Rect(48, 376, 254, 486), color=(0.2, 0.3, 0.5), width=1.2)
    page.draw_line((60, 462), (120, 410), color=(0.2, 0.5, 0.3), width=1.5)
    page.draw_line((120, 410), (190, 440), color=(0.2, 0.5, 0.3), width=1.5)
    page.insert_textbox(pymupdf.Rect(48, 494, 286, 530), "Figure 1: Synthetic throughput curve with caption marker FIGCAPTION003.", fontsize=9.5, fontname="helv")
    # Table with grid and cells.
    xs = [326, 404, 484, 564]
    ys = [376, 406, 432, 458, 486]
    for x in xs:
        page.draw_line((x, ys[0]), (x, ys[-1]), color=(0.2, 0.2, 0.2), width=0.8)
    for y in ys:
        page.draw_line((xs[0], y), (xs[-1], y), color=(0.2, 0.2, 0.2), width=0.8)
    rows = [["Method", "Score", "Latency"], ["Baseline", "72.4", "18.2 ms"], ["Ours", "81.7", "12.6 ms"], ["Ablation", "79.1", "14.0 ms"]]
    for r, row in enumerate(rows):
        for c, cell in enumerate(row):
            page.insert_textbox(pymupdf.Rect(xs[c] + 3, ys[r] + 4, xs[c + 1] - 2, ys[r + 1] - 1), cell, fontsize=8.5, fontname="helv")
    page.insert_textbox(pymupdf.Rect(326, 494, 564, 530), "Table 1: Ablation settings and numeric results table caption TABLECAPTION004.", fontsize=9.5, fontname="helv")
    # Body continuation with in-text formula/reference.
    page.insert_textbox(pymupdf.Rect(48, 552, 564, 610),
        "Section 2 discusses Algorithm 1 and reports values 81.7 and 12.6 ms. Inline formula E = mc^2 and citation [1] remain explicit.", fontsize=10, fontname="helv")
    page.insert_textbox(pymupdf.Rect(48, 626, 564, 684),
        "This second paragraph continues the synthetic paper body with marker BODYCONTINUATION005 so full-text indexing can verify page one content.", fontsize=10, fontname="helv")

    page2 = doc.new_page(width=612, height=792)
    page2.insert_text((48, 54), "2 Algorithm and References", fontsize=15, fontname="hebo")
    page2.insert_textbox(pymupdf.Rect(48, 74, 564, 102), "Algorithm 1: Layout-preserving fixture procedure ALGOCAPTION006", fontsize=11, fontname="hebo")
    algo = [
        "1: Input: document pages P and blocks B",
        "2: Output: translated regions R",
        "3: for each page p in P do",
        "4:   preserve formulas and tables as objects",
        "5: end for",
        "6: return R",
    ]
    for index, line in enumerate(algo):
        page2.insert_text((62, 126 + index * 16), line, fontsize=9.5, fontname="cour")
    page2.insert_textbox(pymupdf.Rect(48, 250, 564, 320),
        "Algorithm lines must retain their explicit kept-as-structure status while surrounding prose stays translatable. BODYALGORITHM007", fontsize=10, fontname="helv")
    page2.insert_text((48, 356), "References", fontsize=12, fontname="hebo")
    page2.insert_textbox(pymupdf.Rect(48, 366, 564, 420), "[1] Fixture Reference. Synthetic acceptance paper, 2025. REFENTRY008", fontsize=9.5, fontname="helv")
    out.mkdir(parents=True, exist_ok=True)
    path = out / "complex-layout.pdf"
    doc.save(path, deflate=True, no_new_id=True)
    doc.close()
    return path


def multipage_ranges(out: Path) -> Path:
    doc = pymupdf.open()
    doc.set_metadata({"title": "Multipage Range Fixture", "author": "Fixture Author"})
    for number in range(1, 13):
        page = doc.new_page(width=612, height=792)
        page.insert_text((48, 60), f"Multipage Range Fixture Page {number:02d}", fontsize=16, fontname="hebo")
        page.insert_textbox(pymupdf.Rect(48, 90, 564, 190),
            f"Unique page marker RANGEPAGE{number:02d}. This deterministic synthetic prose exists to verify page ordering, non-contiguous ranges, reversed ranges and out-of-range rejection.",
            fontsize=11, fontname="helv")
        page.insert_textbox(pymupdf.Rect(48, 220, 564, 320),
            f"Shared cross-page phrase CROSSPAGEPHRASE appears on page {number}. The adjacent pages share vocabulary for annotation-slice checks.",
            fontsize=11, fontname="helv")
    out.mkdir(parents=True, exist_ok=True)
    path = out / "multipage-ranges.pdf"
    doc.save(path, deflate=True, no_new_id=True)
    doc.close()
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="samples/generated")
    args = parser.parse_args(argv)
    out = Path(args.out)
    for function in (complex_layout, multipage_ranges):
        print(function(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
