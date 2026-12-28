#!/usr/bin/env python3
"""Fresh 10,000-PDF import timing against the real Rust core.

Uses the deterministic PDF fixtures produced by scripts/benchmark_library.py
under /tmp/moonlight-scale-10k/pdfs plus the two real corpus PDFs.  It never
touches the user's library and makes no network/model calls.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from benchmark_library import Core, stats  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", type=Path, default=Path("/tmp/moonlight-scale-10k-import"))
    parser.add_argument("--pdf-dir", type=Path, default=Path("/tmp/moonlight-scale-10k/pdfs"))
    parser.add_argument("--report", type=Path, default=ROOT / "artifacts/validation/import-10k.json")
    parser.add_argument("--binary", type=Path, default=ROOT / "core/target/release/moonlight-core")
    args = parser.parse_args()
    fixtures = sorted(args.pdf_dir.glob("fixture-*.pdf"))
    paths = fixtures + [ROOT / "corpus/raw/attn.pdf", ROOT / "corpus/raw/hybridflow.pdf"]
    if len(paths) != 10000:
        raise SystemExit(f"expected 10000 generated/real PDFs, found {len(paths)}")
    args.work_dir.mkdir(parents=True, exist_ok=True)
    library = args.work_dir / "library"
    if (library / "library.db").exists():
        raise SystemExit(f"fresh work-dir required; {library} already exists")
    core = Core(library, args.binary)
    samples = []
    per_1000 = []
    report = {
        "schema": 1,
        "count": len(paths),
        "scope": "Fresh sequential import of 9,998 deterministic generated PDFs + 2 real corpus PDFs through real Rust JSONL/SQLite; no Electron/GUI; no network or model calls",
        "binary_sha256": __import__("hashlib").sha256(args.binary.read_bytes()).hexdigest(),
        "results": {}, "failures": [],
    }
    try:
        started_all = time.perf_counter()
        for index, path in enumerate(paths, 1):
            started = time.perf_counter()
            result = core.call("import_pdfs", paths=[str(path)])[0]
            elapsed = (time.perf_counter() - started) * 1000
            if result.get("status") != "imported":
                raise AssertionError((path.name, result))
            samples.append(elapsed)
            if index % 1000 == 0:
                per_1000.append({"count": index, "window": stats(samples[-1000:])})
                print(f"imported {index}/{len(paths)} window_p95={per_1000[-1]['window']['p95_ms']}ms", flush=True)
        total_seconds = time.perf_counter() - started_all
        report["import_seconds"] = round(total_seconds, 3)
        report["results"]["single_pdf_import"] = stats(samples)
        report["results"]["per_1000_windows"] = per_1000
        page = core.call("list_papers_page", limit=1)
        assert page["total"] == len(paths), page["total"]
        assert core.call("ping")["pong"]
        report["verified"] = {"papers": page["total"]}
        report["failures"] = [] if report["results"]["single_pdf_import"]["p95_ms"] <= 1000 else [
            f"import p95 {report['results']['single_pdf_import']['p95_ms']}ms > 1000ms"
        ]
        report["budget_ms_p95"] = 1000
    finally:
        core.close()
    with sqlite3.connect(library / "library.db") as db:
        report["counts"] = {table: db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                            for table in ("papers", "versions", "blocks")}
        report["integrity_check"] = db.execute("PRAGMA integrity_check").fetchone()[0]
        assert report["integrity_check"] == "ok"
    report["completed"] = not report["failures"]
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["completed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
