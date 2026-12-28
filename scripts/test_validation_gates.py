#!/usr/bin/env python3
"""Regression tests for the M0 validation gates.

Covers four defects fixed in ``moonlight/validate.py`` and
``moonlight/metrics.py`` (2026-11-17):

A. an empty probe list used to make ``page_range_mapping`` (and the other
   aggregation gates) report ``pass`` because ``all([])`` is true — no evidence
   is now ``not_run``, never ``pass``;
B. a 0-byte/truncated translated PDF used to abort ``run_m0`` before the
   report was written — one bad output is now a per-sample ``failed``;
C. ``--reuse`` used to accept any stale ``*.mono.pdf`` regardless of the
   requested page range — a cache hit now has to match the run sidecar
   (source sha256, requested pages, output sha256) or the engine runs again;
D. the ±3/6 pt neighbour window used to credit an adjacent *untranslated*
   block with its neighbour's translated text, inflating coverage.

Run with the prepared environment (``pymupdf`` is required for B/C/D):

    python3 scripts/test_validation_gates.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

try:
    import pymupdf
except ImportError:  # pragma: no cover - the repo env ships pymupdf
    pymupdf = None

if pymupdf is not None:
    from moonlight import metrics, validate

FIXTURE_PDF = ROOT / "samples" / "generated" / "narrow-column.pdf"


def _sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _gate(gates, gate_id):
    return next(g for g in gates if g["id"] == gate_id)


def _analysis(geometry_ok: bool = True, coverage: float | None = 0.99, blocks=None) -> dict:
    """Minimal analysis payload shaped like ``validate.evaluate_sample`` output."""
    return {
        "geometry": {"ok": geometry_ok, "issues": [] if geometry_ok else ["page count 15 -> 14"]},
        "overall": {
            "required_blocks": 1,
            "translated": 1,
            "retained_source": 0,
            "failed": 0,
            "coverage": coverage,
            "font_ok_ratio": 1.0,
            "start_offset_within_limit_ratio": 1.0,
        },
        "per_page": {"1": {"required": 1, "translated": 1, "coverage": coverage}},
        "blocks": blocks or [],
    }


def _result(sample_id: str, analysis: dict | None) -> dict:
    return {"sample_id": sample_id, "status": "completed" if analysis else "failed", "analysis": analysis}


GOOD_PROBES = [
    {"id": "middle-page", "status": "completed", "geometry_ok": True,
     "requested_pages": [5], "translated_pages_detected": [5], "output_pages": 15},
    {"id": "non-contiguous", "status": "completed", "geometry_ok": True,
     "requested_pages": [3, 9], "translated_pages_detected": [3, 9], "output_pages": 15},
]
BAD_PROBES = [
    dict(GOOD_PROBES[0]),
    {"id": "non-contiguous", "status": "failed", "geometry_ok": False,
     "requested_pages": [3, 9], "translated_pages_detected": [3], "output_pages": 14},
]
GOOD_EDGE = [
    {"id": "corrupt", "status": "rejected"},
    {"id": "encrypted", "status": "rejected"},
    {"id": "scanned-page", "status": "unsupported"},
]


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class GateTableNoEvidence(unittest.TestCase):
    """A: no probes/samples must be ``not_run``, not ``pass``."""

    def test_empty_range_probes_are_not_run(self):
        gates = validate.gate_table([], edge_results=[], range_results=[])
        gate = _gate(gates, "page_range_mapping")
        self.assertEqual(gate["status"], "not_run")
        self.assertEqual(gate["evidence"], [])
        self.assertTrue(gate.get("reason"), "not_run must explain why (no range probes requested)")

    def test_requested_but_untranslated_pages_fail_even_when_page_count_matches(self):
        probe = dict(GOOD_PROBES[0], translated_pages_detected=[])
        self.assertEqual(_gate(validate.gate_table([], range_results=[probe]), "page_range_mapping")["status"], "fail")

    def test_failed_sample_overrides_unmeasured_gates(self):
        gates = validate.gate_table([{"sample_id": "broken", "status": "failed"}], range_results=[])
        self.assertEqual(validate.overall_status(gates), "fail")

    def test_empty_edge_results_are_not_run(self):
        gates = validate.gate_table([], edge_results=[], range_results=[])
        self.assertEqual(_gate(gates, "edge_cases")["status"], "not_run")

    def test_no_measured_sample_is_not_run(self):
        gates = validate.gate_table([], edge_results=[], range_results=[])
        self.assertEqual(_gate(gates, "document_geometry")["status"], "not_run")
        self.assertEqual(_gate(gates, "fallback_transparency")["status"], "not_run")

    def test_missing_evidence_does_not_fail_the_run(self):
        # not_run must never be folded into pass (and never into fail).
        gates = validate.gate_table([], edge_results=[], range_results=[])
        self.assertEqual(validate.overall_status(gates), "not_run")

    def test_failing_range_probe_is_fail(self):
        gates = validate.gate_table([_result("s", _analysis())], GOOD_EDGE, BAD_PROBES)
        self.assertEqual(_gate(gates, "page_range_mapping")["status"], "fail")

    def test_passing_range_probes_are_pass(self):
        gates = validate.gate_table([_result("s", _analysis())], GOOD_EDGE, GOOD_PROBES)
        gate = _gate(gates, "page_range_mapping")
        self.assertEqual(gate["status"], "pass")
        self.assertEqual(len(gate["evidence"]), 2)

    def test_passing_edge_probes_are_pass(self):
        gates = validate.gate_table([_result("s", _analysis())], GOOD_EDGE, GOOD_PROBES)
        self.assertEqual(_gate(gates, "edge_cases")["status"], "pass")

    def test_measured_sample_keeps_geometry_pass_fail(self):
        gates = validate.gate_table([_result("s", _analysis())], GOOD_EDGE, GOOD_PROBES)
        self.assertEqual(_gate(gates, "document_geometry")["status"], "pass")
        broken = _result("s", _analysis(geometry_ok=False))
        gates = validate.gate_table([broken], GOOD_EDGE, GOOD_PROBES)
        self.assertEqual(_gate(gates, "document_geometry")["status"], "fail")
        self.assertEqual(_gate(gates, "document_geometry")["evidence"], ["s"])


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class CorruptOutputIsolation(unittest.TestCase):
    """B: one unreadable output must not abort the run."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moonlight-gates-b-")
        self.base = Path(self.tmp.name)
        self.sample = {
            "id": "fixture",
            "file": str(FIXTURE_PDF),
            "source": {"sha256": _sha256(FIXTURE_PDF)},
            "selected_pages": [0],
            "annotations": [],
        }
        self.writer = validate.ArtifactWriter(self.base / "artifacts")

    def tearDown(self):
        self.tmp.cleanup()

    def test_zero_byte_output_is_a_failure_not_a_crash(self):
        bad = self.base / "fixture.zh-CN.mono.pdf"
        bad.write_bytes(b"")
        measured = validate.measure_output(self.sample, bad, self.writer)
        self.assertNotIn("analysis", measured)
        self.assertIn("error", measured)
        self.assertIn("EmptyFileError", measured["error"])
        self.assertTrue(measured["reason"])

    def test_truncated_output_is_flagged_not_a_crash(self):
        bad = self.base / "fixture.zh-CN.mono.pdf"
        bad.write_bytes(FIXTURE_PDF.read_bytes()[:120])
        # PyMuPDF parses some truncated files leniently; either way it must be a
        # per-sample outcome, never an exception escaping the harness.
        measured = validate.measure_output(self.sample, bad, self.writer)
        if "analysis" in measured:
            self.assertFalse(measured["analysis"]["geometry"]["ok"])
        else:
            self.assertIn("error", measured)

    def test_valid_output_is_measured(self):
        measured = validate.measure_output(self.sample, FIXTURE_PDF, self.writer)
        self.assertIn("analysis", measured)
        self.assertTrue(measured["analysis"]["geometry"]["ok"])


class _FakeEngine:
    """Engine stand-in: records calls and writes a plausible mono.pdf."""

    def __init__(self):
        self.calls = 0
        self.cfg = SimpleNamespace(model="fake-model", provider="fake-provider")

    def version_info(self):
        return {"babeldoc": None, "babeldoc_cli": None, "pymupdf": None,
                "python": sys.version.split()[0], "executable": None}

    def translate(self, pdf, out_dir, pages=None, log_path=None, progress=None):
        self.calls += 1
        out_dir = Path(out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        dest = out_dir / f"{Path(pdf).stem}.zh-CN.mono.pdf"
        shutil.copy2(pdf, dest)
        log = out_dir / "babeldoc.log"
        log.write_text(f"fake engine pages={pages}\n", encoding="utf-8")
        return {"status": "completed", "returncode": 0, "elapsed_s": 0.01,
                "log": str(log), "outputs": [str(dest)]}


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class ReuseMustMatchRequest(unittest.TestCase):
    """C: ``--reuse`` may not borrow an artifact from another request scope."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moonlight-gates-c-")
        self.base = Path(self.tmp.name)
        self.sample = {
            "id": "fixture",
            "file": str(FIXTURE_PDF),
            "source": {"sha256": _sha256(FIXTURE_PDF)},
        }
        self.engine = _FakeEngine()

    def tearDown(self):
        self.tmp.cleanup()

    def _outdir(self, name="fixture"):
        return self.base / "outputs" / name

    def test_stale_output_without_sidecar_is_not_reused(self):
        outdir = self._outdir()
        outdir.mkdir(parents=True)
        shutil.copy2(FIXTURE_PDF, outdir / "fixture.zh-CN.mono.pdf")
        result, run = validate.translate_sample(self.sample, outdir, self.engine, pages=None, reuse=True)
        self.assertEqual(self.engine.calls, 1, "a stale output without run.json must not be reused")
        self.assertFalse(result.get("reused"))
        self.assertEqual(run.pages_requested, "all")

    def test_output_from_another_page_range_is_not_reused(self):
        outdir = self._outdir()
        validate.translate_sample(self.sample, outdir, self.engine, pages="5")
        self.assertEqual(self.engine.calls, 1)
        # a full-document run must not accept the page-5 artifact
        result, run = validate.translate_sample(self.sample, outdir, self.engine, pages=None, reuse=True)
        self.assertEqual(self.engine.calls, 2, "pages=5 output must not satisfy a pages=all request")
        self.assertFalse(result.get("reused"))
        self.assertEqual(run.pages_requested, "all")

    def test_matching_sidecar_is_reused(self):
        outdir = self._outdir()
        validate.translate_sample(self.sample, outdir, self.engine, pages="5")
        result, run = validate.translate_sample(self.sample, outdir, self.engine, pages="5", reuse=True)
        self.assertEqual(self.engine.calls, 1, "an identical request should hit the verified cache")
        self.assertTrue(result.get("reused"))
        self.assertTrue(result.get("reuse_verified"))
        self.assertEqual(run.pages_requested, "5")

    def test_cache_tracks_model_and_ignores_malformed_metadata(self):
        outdir = self._outdir()
        validate.translate_sample(self.sample, outdir, self.engine, pages="5")
        self.engine.cfg.model = "new-model"
        validate.translate_sample(self.sample, outdir, self.engine, pages="5", reuse=True)
        self.assertEqual(self.engine.calls, 2)
        (outdir / validate.REUSE_META).write_text("[]", encoding="utf-8")
        validate.translate_sample(self.sample, outdir, self.engine, pages="5", reuse=True)
        self.assertEqual(self.engine.calls, 3)

    def test_modified_output_is_not_reused(self):
        outdir = self._outdir()
        first, _ = validate.translate_sample(self.sample, outdir, self.engine, pages="5")
        output = Path(first["outputs"][0])
        with output.open("ab") as fh:
            fh.write(b"tampered")
        result, _ = validate.translate_sample(self.sample, outdir, self.engine, pages="5", reuse=True)
        self.assertEqual(self.engine.calls, 2, "an edited output must fail the sha256 check")
        self.assertFalse(result.get("reused"))

    def test_sidecar_records_request_scope(self):
        outdir = self._outdir()
        result, _ = validate.translate_sample(self.sample, outdir, self.engine, pages="3,9")
        meta = json.loads((outdir / validate.REUSE_META).read_text(encoding="utf-8"))
        output = Path(result["outputs"][0])
        self.assertEqual(meta["pages_requested"], "3,9")
        self.assertEqual(meta["source_sha256"], self.sample["source"]["sha256"])
        self.assertEqual(meta["output"], output.name)
        self.assertEqual(meta["output_sha256"], _sha256(output))


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class NeighbourBlockNotCredited(unittest.TestCase):
    """D: a translated block must not make its untranslated neighbour pass."""

    def _docs(self):
        src = pymupdf.open()
        sp = src.new_page(width=612, height=792)
        lines_a = ["The first paragraph is translated below,", "because it is required body prose."]
        lines_b = ["The second paragraph was never translated,", "the target page is empty in this region."]
        for i, line in enumerate(lines_a):
            sp.insert_text((72, 120 + i * 14), line, fontsize=10)
        for i, line in enumerate(lines_b):
            sp.insert_text((72, 150 + i * 14), line, fontsize=10)

        tgt = pymupdf.open()
        tp = tgt.new_page(width=612, height=792)
        for i, line in enumerate(["第一段已经翻译成中文，", "占据了第三行的位置。"]):
            tp.insert_text((72, 120 + i * 14), line, fontsize=10, fontname="china-s")
        # block B's rectangle stays completely empty: nothing was translated there.

        def block(idx, lines, base):
            rect = pymupdf.Rect(72, base - 11, 540, base + (len(lines) - 1) * 14 + 4)
            return {"block_index": idx, "type": "text", "bbox": list(rect), "column": "full",
                    "text": "\n".join(lines), "line_count": len(lines), "median_size": 10.0,
                    "font": "Helvetica", "kind": "body", "required": True, "reason": "",
                    "chars": sum(len(x) for x in lines), "cjk": 0}

        ann = [{"page": 0, "blocks": [block(0, lines_a, 120), block(1, lines_b, 150)]}]
        return src, tgt, ann

    def test_untranslated_neighbour_is_not_counted_as_translated(self):
        src, tgt, ann = self._docs()
        out = metrics.analyze_range(src, tgt, ann)
        blocks = {b["block_index"]: b for b in out["blocks"]}
        self.assertEqual(blocks[0]["status"], "translated")
        self.assertEqual(blocks[1]["status"], "failed",
                         "empty neighbour region borrowed the translated line above it")
        self.assertEqual(blocks[1]["target_cjk"], 0)
        self.assertEqual(out["overall"]["coverage"], 0.5)


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class MetricsStillCountsTranslatedText(unittest.TestCase):
    """D guard: the neighbour filter must not suppress a block's own text."""

    def test_translated_block_keeps_its_own_text(self):
        src = pymupdf.open()
        src.new_page(width=612, height=792)
        tgt = pymupdf.open()
        tp = tgt.new_page(width=612, height=792)
        tp.insert_text((72, 120), "这是本块自己的译文，不应该被邻块过滤器丢掉。", fontsize=10, fontname="china-s")
        ann = [{"page": 0, "blocks": [{"block_index": 0, "type": "text", "bbox": [72, 105, 540, 130],
                                       "kind": "body", "required": True, "chars": 60, "median_size": 10.0}]}]
        out = metrics.analyze_range(src, tgt, ann)
        self.assertEqual(out["blocks"][0]["status"], "translated")
        self.assertGreaterEqual(out["blocks"][0]["target_cjk"], 6)


@unittest.skipUnless(pymupdf is not None, "pymupdf is required")
class RunM0SurvivesBadSample(unittest.TestCase):
    """B: the whole run must finish and write its report despite a bad output."""

    class _Engine:
        def __init__(self, cfg):
            self.cfg = SimpleNamespace(model="fake-model", provider="fake-provider")

        def version_info(self):
            return {"babeldoc": None, "babeldoc_cli": None, "pymupdf": None,
                    "python": sys.version.split()[0], "executable": None}

        def build_command(self, pdf, out_dir, base_url, token, pages):
            return ["fake-babeldoc", str(pdf), "--output", str(out_dir)]

        def translate(self, pdf, out_dir, pages=None, log_path=None, progress=None):
            out_dir = Path(out_dir)
            out_dir.mkdir(parents=True, exist_ok=True)
            stem = Path(pdf).stem
            dest = out_dir / f"{stem}.zh-CN.mono.pdf"
            if stem == "boom":
                raise RuntimeError("engine crashed for this sample")
            if stem == "corrupt":
                dest.write_bytes(b"")          # 0-byte output, as a killed engine leaves
            else:
                shutil.copy2(pdf, dest)
            log = out_dir / "babeldoc.log"
            log.write_text(f"fake pages={pages}\n", encoding="utf-8")
            return {"status": "completed", "returncode": 0, "elapsed_s": 0.01,
                    "log": str(log), "outputs": [str(dest)]}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moonlight-gates-run-")
        self.base = Path(self.tmp.name)
        self.pdfs = {}
        for name in ("good", "corrupt", "boom"):
            dest = self.base / f"{name}.pdf"
            shutil.copy2(FIXTURE_PDF, dest)
            self.pdfs[name] = dest
        self.patches = [
            mock.patch.object(validate, "BabelDocEngine", self._Engine),
            mock.patch.object(validate, "collect_environment", lambda *a, **k: {"python": "test"}),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def _corpus(self, names, name="corpus.json"):
        path = self.base / name
        samples = [{
            "id": n, "kind": "core", "title": n, "file": str(self.pdfs[n]),
            "source": {"sha256": _sha256(self.pdfs[n])},
            "selected_pages": [], "annotations": [],
        } for n in names]
        path.write_text(json.dumps({"protocol": 1, "created_at": "test", "samples": samples}), encoding="utf-8")
        return path

    def test_corrupt_output_does_not_lose_the_report(self):
        result = validate.run_m0(self._corpus(("good", "corrupt")), self.base / "out", validate.EngineConfig(),
                                 edge_cases=False, pages="1", run_id="test-run")
        root = Path(result["root"])
        self.assertTrue((root / "report.md").is_file(), "report.md must be written")
        metrics = json.loads((root / "metrics.json").read_text(encoding="utf-8"))
        by_id = {s["sample_id"]: s for s in metrics["samples"]}
        self.assertEqual(by_id["corrupt"]["status"], "failed")
        self.assertIn("EmptyFileError", by_id["corrupt"]["error"])
        self.assertIn("analysis", by_id["good"], "a later sample must still be measured")
        self.assertTrue((root / "failures" / "corrupt.json").is_file())
        # --pages skips the range probes, so that gate must say not_run, not pass
        self.assertEqual(_gate(metrics["gates"], "page_range_mapping")["status"], "not_run")
        self.assertNotEqual(result["status"], "pass")

    def test_engine_crash_still_leaves_evidence_on_disk(self):
        with self.assertRaises(RuntimeError):
            validate.run_m0(self._corpus(("good", "boom")), self.base / "out2", validate.EngineConfig(),
                            edge_cases=False, pages="1", run_id="crash-run")
        root = self.base / "out2" / "crash-run"
        self.assertTrue((root / "report.md").is_file(), "finally-block must write report.md")
        metrics = json.loads((root / "metrics.json").read_text(encoding="utf-8"))
        self.assertEqual([s["sample_id"] for s in metrics["samples"]], ["good"])


if __name__ == "__main__":
    if pymupdf is None:  # pragma: no cover
        print("SKIP: pymupdf is not importable; gate tests need it (pip install pymupdf)", file=sys.stderr)
        raise SystemExit(0)
    unittest.main(verbosity=2)
