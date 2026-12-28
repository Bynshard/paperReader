"""Seeded PDF parsing regressions using generated documents with known page text.

Run after building the Rust release binary, with pymupdf installed:
    python scripts/fuzz_pdf_parsing.py --seed 20261204 --cases 256
"""
import argparse
import collections
import hashlib
from contextlib import nullcontext
import json
import os
from pathlib import Path
from queue import Empty, Queue
import random
import re
import subprocess
import tempfile
from threading import Thread
import unicodedata

import pymupdf


ROOT = Path(__file__).resolve().parents[1]
FEATURES = ("plain", "accented", "cjk", "traditional", "japanese", "korean", "form", "blank", "image", "short")
TEXT = {
    "plain": "Reliable Latin text survives multiple PDF content streams.",
    "accented": "Résumé: naïve façade, café, Übergröße.",
    "cjk": "中文论文全文检索测试",
    "traditional": "繁體中文論文全文檢索測試",
    "japanese": "日本語の論文検索テスト",
    "korean": "한국어 논문 검색 테스트",
    "short": "Short",
}
CJK_FONTS = {"cjk": "china-s", "traditional": "china-t", "japanese": "japan", "korean": "korea"}

# Use the same parser/asset paths as the desktop fallback. Keep one Node
# process alive across cases to avoid measuring hundreds of cold starts.
PDFJS_BRIDGE = r"""
const path = require('node:path');
const { createInterface } = require('node:readline');
const { extractPdfText } = require('./app/electron/pdf-text-worker.cjs');
(async () => {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      const options = JSON.parse(line);
      const assets = path.resolve('app/node_modules/pdfjs-dist');
      const result = await extractPdfText({ ...options, assets });
      console.log(JSON.stringify(result));
    } catch (error) { console.log(JSON.stringify({ error: String(error) })); }
  }
})();
"""


def compact(text):
    return re.sub(r"\s+", "", unicodedata.normalize("NFC", text))


def write_pdf(path, features, rng, serial):
    """Create PDFs from page recipes and return the expected text in page order."""
    expected = []
    with pymupdf.open() as doc:
        doc.set_metadata({"title": f"PDF parsing fixture {serial}", "author": "Fixture Author"})
        rotated = cropped = inherited = False
        for number, feature in enumerate(features):
            page = doc.new_page(width=420, height=320)
            marker = f"PageKey{serial:05d}X{number:02d}"
            if feature == "form":
                sentence = f"{marker} Text painted inside a form."
                with pymupdf.open() as embedded:
                    embedded.new_page(width=420, height=320).insert_text((55, 65), sentence)
                    page.show_pdf_page(page.rect, embedded, 0)
                texts = [sentence]
            elif feature == "image":
                # A tiny raster page has graphics and zero native characters.
                w, h = 24, 16
                pixels = bytes(0 if 3 < x < 21 and y % 4 == 1 else 255 for y in range(h) for x in range(w))
                page.insert_image(pymupdf.Rect(50, 55, 220, 170),
                                  pixmap=pymupdf.Pixmap(pymupdf.csGRAY, w, h, pixels, False))
                texts = []
            elif feature == "blank":
                texts = []
            else:
                sentence = f"{marker} {TEXT[feature]}" if feature != "short" else marker
                texts = [sentence]
                font = CJK_FONTS[feature] if feature in CJK_FONTS else rng.choice(("helv", "tibo", "cour"))
                page.insert_text((55, 65), sentence, fontname=font)
                if feature != "short" and rng.getrandbits(1):
                    texts.append("Second content stream on this page.")
                    page.insert_text((55, 90), texts[-1])
            expected.append(texts)

            rotation = rng.choice((0, 0, 90, 180, 270))
            if rotation:
                page.set_rotation(rotation)
                rotated = True
            if rng.getrandbits(1):
                page.set_cropbox(pymupdf.Rect(12, 15, 390, 280))
                cropped = True
            if rng.getrandbits(1):
                kind, parent = doc.xref_get_key(page.xref, "Parent")
                if kind == "xref":
                    doc.xref_set_key(int(parent.split()[0]), "MediaBox", "[0 0 420 320]")
                    doc.xref_set_key(page.xref, "MediaBox", "null")
                    inherited = True
        streams = rng.getrandbits(1)
        doc.save(path, deflate=bool(rng.getrandbits(1)), use_objstms=streams)
    tags = set(features)
    tags.update(key for key, value in (("rotate", rotated), ("crop", cropped),
                                       ("inherited_media_box", inherited), ("object_streams", streams)) if value)
    return expected, tags


class Parser:
    def __init__(self, command):
        self.command = command

    def __enter__(self):
        self.child = subprocess.Popen(
            self.command, cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, encoding="utf-8",
        )
        self.lines = Queue()

        def read_lines():
            for line in self.child.stdout:
                self.lines.put(line)
            self.lines.put(None)

        self.reader = Thread(target=read_lines, daemon=True)
        self.reader.start()
        return self

    def __exit__(self, *_):
        self.child.stdin.close()
        try:
            self.child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.child.kill()
            self.child.wait()
        self.reader.join()
        self.child.stdout.close()

    def send(self, value):
        self.child.stdin.write(json.dumps(value) + "\n")
        self.child.stdin.flush()

    def read(self):
        try:
            line = self.lines.get(timeout=30)
        except Empty as exc:
            raise RuntimeError(f"Parser timed out: {self.command[0]}") from exc
        if line is None:
            raise RuntimeError(f"Parser exited before returning a result: {self.command[0]}")
        return json.loads(line)


def inspect(worker, path):
    worker.send(os.fspath(path))
    validation = worker.read()
    return validation if "error" in validation else worker.read()


def recover(path, response, pdfjs):
    if "error" in response or not response["result"][0]["unextracted_pages"] or pdfjs is None:
        return 0
    meta, text = response["result"]
    pages = text.split("\f") if text else [""] * meta["pages"]
    pdfjs.send({"filename": os.fspath(path), "pages": meta["failed_text_pages"]})
    result = pdfjs.read()
    if "error" in result:
        return 0
    for item in result["entries"]:
        pages[item["page"]] = item["text"].replace("\f", "\n")
    meta["unextracted_pages"] -= result["parsedPages"]
    response["result"][1] = "\f".join(pages)
    return result["parsedPages"]


def check(response, expected):
    if "error" in response:
        return [response["error"]]
    meta, text = response["result"]
    issues = []
    if meta["unextracted_pages"]:
        issues.append(f'extractor skipped {meta["unextracted_pages"]} page(s)')
    actual = text.split("\f")
    if meta["pages"] != len(expected) or len(actual) != len(expected):
        issues.append(f'{meta["pages"]} metadata pages, {len(actual)} text slots, expected {len(expected)}')
    for number, (page, snippets) in enumerate(zip(actual, expected), 1):
        page_text = compact(page)
        if not snippets and page_text:
            issues.append(f"page {number}: invented text on a text-free page")
        for snippet in snippets:
            if compact(snippet) not in page_text:
                issues.append(f"page {number}: missing {snippet!r}, got {page[:160]!r}")
        expected_markers = re.findall(r"PageKey\d+X\d+", "".join(snippets))
        if re.findall(r"PageKey\d+X\d+", page_text) != expected_markers:
            issues.append(f"page {number}: page marker missing, duplicated or on the wrong page")
    return issues


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--seed", type=int, default=20261204)
    args.add_argument("--cases", type=int, default=256)
    args.add_argument("--core", type=Path, default=ROOT / "core/target/release/moonlight-core")
    args.add_argument("--rust-only", action="store_true", help="Measure native extraction without desktop recovery")
    args.add_argument("--report", type=Path, help="Write the JSON summary to this path")
    options = args.parse_args()
    rng = random.Random(options.seed)
    failures = []
    counts = collections.Counter()
    total_pages = 0
    recovered = 0
    secondary = nullcontext() if options.rust_only else Parser(["node", "-e", PDFJS_BRIDGE])
    with tempfile.TemporaryDirectory(prefix="moonlight-pdf-fuzz-") as scratch, Parser(
        [str(options.core.resolve()), "--pdf-metadata-worker"],
    ) as worker, secondary as pdfjs:
        recipes = [[feature] for feature in FEATURES]
        recipes.extend(rng.choices(FEATURES, k=rng.randint(1, 8)) for _ in range(options.cases))
        for index, recipe in enumerate(recipes):
            path = Path(scratch) / f"{index:05d}.pdf"
            expected, tags = write_pdf(path, recipe, rng, index)
            counts.update(tags)
            total_pages += len(recipe)
            response = inspect(worker, path)
            recovered += recover(path, response, pdfjs)
            issues = check(response, expected)
            if issues:
                failures.append((index, recipe, issues))
        for name in ("corrupt.pdf", "encrypted.pdf"):
            if "error" not in inspect(worker, ROOT / "samples/generated" / name):
                failures.append((name, [], ["invalid or password-protected PDF was accepted"]))
    summary = {"seed": options.seed, "documents": len(recipes), "pages": total_pages,
               "negative_controls": 2, "features": counts, "recovered_pages": recovered,
               "failed_documents": len(failures),
               "limitations": [
                   "Synthetic PDFs generated from known text recipes; not real publisher PDFs or translation-quality review.",
                   "Negative controls are samples/generated/corrupt.pdf and encrypted.pdf.",
               ],
               "negative_control_files": {
                   name: {"sha256": hashlib.sha256((ROOT / "samples/generated" / name).read_bytes()).hexdigest()}
                   for name in ("corrupt.pdf", "encrypted.pdf")
               }}
    if options.report:
        options.report.parent.mkdir(parents=True, exist_ok=True)
        options.report.write_text(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
    for index, recipe, issues in failures[:15]:
        print(f"{index} {recipe}: " + " | ".join(issues))
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
