"""Measure batch category/tag/trash/restore operations on the 10k library."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import time

from benchmark_library import Core, ROOT


def stats(samples):
    ordered = sorted(samples)
    def percentile(p):
        return round(ordered[max(0, math.ceil(len(ordered) * p) - 1)], 3)
    return dict(runs=len(samples), median_ms=percentile(.5), p95_ms=percentile(.95),
                p99_ms=percentile(.99), max_ms=round(max(samples), 3))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", type=Path, default=Path("/tmp/moonlight-scale-10k"))
    parser.add_argument("--report", type=Path, default=ROOT / "artifacts/validation/batch-ops.json")
    parser.add_argument("--binary", type=Path, default=ROOT / "core/target/release/moonlight-core")
    parser.add_argument("--batch-size", type=int, default=200)
    parser.add_argument("--repeats", type=int, default=15)
    args = parser.parse_args()
    base = args.work_dir.resolve()
    imports_path = base / "imports.json"
    if not imports_path.is_file():
        raise SystemExit(f"missing {imports_path}; run scripts/benchmark_library.py first")
    imports = json.loads(imports_path.read_text(encoding="utf-8"))
    ids = [item["paper_id"] for item in imports[:args.batch_size]]
    assert len(ids) == args.batch_size
    core = Core(base / "library", args.binary)
    report = dict(
        schema=1, scope="Actual Rust JSONL/SQLite 10k library; batch category/tag/trash/restore through public RPC",
        batch_size=args.batch_size, repeats=args.repeats, results={}, failures=[],
    )
    try:
        initial = core.call("list_papers_page", limit=1)
        assert initial["total"] == len(imports), initial["total"]
        taxonomy = core.call("list_taxonomy")
        category = next((c["id"] for c in taxonomy["categories"] if c["name"] == "Category 000"), None)
        if category is None:
            category = core.call("add_category", name="Batch benchmark category")["id"]
        tag = "batch-benchmark-tag"
        report["library_papers"] = initial["total"]

        def measure(name, fn):
            samples = []
            for _ in range(args.repeats):
                start = time.perf_counter()
                fn()
                samples.append((time.perf_counter() - start) * 1000)
            report["results"][name] = stats(samples)

        # Category add/remove.
        core.call("bulk_unassign", paper_ids=ids, category_id=category, tags=[])
        measure("batch_assign_category", lambda: core.call("bulk_assign", paper_ids=ids, category_id=category, tags=[]))
        measure("batch_unassign_category", lambda: core.call("bulk_unassign", paper_ids=ids, category_id=category, tags=[]))
        # Tags add/remove.
        core.call("bulk_unassign", paper_ids=ids, tags=[tag])
        measure("batch_assign_tag", lambda: core.call("bulk_assign", paper_ids=ids, tags=[tag]))
        measure("batch_unassign_tag", lambda: core.call("bulk_unassign", paper_ids=ids, tags=[tag]))
        # Trash and restore; always leave every paper restored.
        restore_samples = []
        trash_samples = []
        for _ in range(args.repeats):
            start = time.perf_counter()
            response = core.call("bulk_trash", paper_ids=ids)
            trash_samples.append((time.perf_counter() - start) * 1000)
            assert response["updated"] == args.batch_size, response
            start = time.perf_counter()
            response = core.call("bulk_restore", paper_ids=ids)
            restore_samples.append((time.perf_counter() - start) * 1000)
            assert response["updated"] == args.batch_size, response
        report["results"]["batch_trash"] = stats(trash_samples)
        report["results"]["batch_restore"] = stats(restore_samples)

        # Verify all selected papers are active and library/search state is intact.
        after = core.call("list_papers_page", limit=1)
        trashed = core.call("list_papers_page", trashed=True, limit=1)
        detail = core.call("get_paper", paper_id=ids[-1])
        assert after["total"] == initial["total"], (after["total"], initial["total"])
        assert trashed["total"] == 0, trashed["total"]
        assert detail["deleted"] is False
        search = core.call("list_papers_page", query="attention", limit=100)
        assert search["total"] >= initial["total"] - 2, search["total"]
        report["verified"] = {"active_total": after["total"], "trash_total": trashed["total"], "search_attention_total": search["total"]}
        # Batch operations are interactive management actions; keep an explicit
        # 1000ms per 200-paper batch budget rather than silently ignoring slow SQL.
        budget = 1000
        report["budget_ms_p95"] = budget
        report["failures"] = [f"{name}: p95 {value['p95_ms']} > {budget} ms"
                              for name, value in report["results"].items() if value["p95_ms"] > budget]
        report["completed"] = not report["failures"]
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0 if report["completed"] else 1
    finally:
        core.close()


if __name__ == "__main__":
    raise SystemExit(main())
