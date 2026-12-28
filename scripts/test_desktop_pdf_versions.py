"""Python fallback regressions for linked PDFs, source versions and quiet engines."""
import io
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import pymupdf

from moonlight.desktop import Library, Server
from moonlight.engine import BabelDocEngine, EngineConfig


class DesktopPdfVersions(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.lib = Library(self.root / "library")
        self.addCleanup(self.lib.db.close)
        self.server = Server(self.lib, io.StringIO())

    def import_pdf(self, title, copy):
        path = self.root / f"{title}.pdf"
        with pymupdf.open() as document:
            document.new_page().insert_text((40, 60), title)
            document.save(path)
        return path, self.server.dispatch("import_pdfs", {"paths": [str(path)], "copy": copy})[0]

    def test_linked_import_reads_its_original_and_detects_replacement(self):
        path, item = self.import_pdf("linked", False)
        params = {"version_id": item["version_id"]}
        self.assertEqual(self.server.dispatch("pdf_stream_path", params)["path"], str(path))
        self.assertEqual(self.server.dispatch("pdf_stream_path", params)["path"], str(path))
        path.write_bytes(b"%PDF-changed")
        with self.assertRaisesRegex(ValueError, "PDF 已更改"):
            self.server.dispatch("pdf_stream_path", params)

    def test_explicit_source_reaches_engine_and_output_version(self):
        _, first = self.import_pdf("first", True)
        second_path, second = self.import_pdf("second", False)
        params = {"paper_id": first["paper_id"], "version_id": second["version_id"]}
        with self.assertRaises(KeyError):
            self.server.dispatch("start_translate", params)
        with self.lib.db:
            self.lib.db.execute("UPDATE versions SET paper_id=? WHERE id=?", (first["paper_id"], second["version_id"]))
        used = []

        def translate(engine, source, run_dir, **kwargs):
            used.append(source)
            out = run_dir / "test.mono.pdf"
            shutil.copy2(source, out)
            return {"status": "completed", "outputs": [str(out)]}

        with patch.object(BabelDocEngine, "translate", translate), patch.object(BabelDocEngine, "version_info", return_value={}):
            job_id = self.server.dispatch("start_translate", params)["job_id"]
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                job = self.lib.get_job(job_id)
                if job["status"] in {"completed", "failed"}:
                    break
                time.sleep(.02)
        self.assertEqual(job["status"], "completed", job)
        self.assertEqual(used, [second_path])
        self.assertEqual(job["source_version_id"], second["version_id"])
        translated = self.server.dispatch("paper_pdf", {"paper_id": first["paper_id"], "kind": "translated"})
        self.assertEqual(Path(translated["path"]).read_bytes(), second_path.read_bytes())
        outputs = [v for v in self.lib.get_paper(first["paper_id"])["versions"] if v["kind"] == "translated"]
        self.assertEqual(outputs[0]["source_version_id"], second["version_id"])

    def test_quiet_child_obeys_cancel_and_timeout(self):
        for cancel_now in (True, False):
            with self.subTest(cancel_now=cancel_now):
                flag = threading.Event()
                cfg = EngineConfig(timeout_s=1)
                engine = BabelDocEngine(cfg)
                command = [sys.executable, "-c", "import time; time.sleep(8)"]
                def progress(event):
                    if cancel_now and event["phase"] == "parsing":
                        flag.set()
                with patch("moonlight.engine.ModelGateway"), patch.object(engine, "build_command", return_value=command):
                    started = time.monotonic()
                    result = engine.translate(self.root / "quiet.pdf", self.root, cancel=flag, progress=progress)
                    elapsed = time.monotonic() - started
                self.assertLess(elapsed, 4)
                if cancel_now:
                    self.assertEqual(result["status"], "cancelled")
                else:
                    self.assertEqual(result["status"], "failed")
                    self.assertIn("1 秒", result["error"])


if __name__ == "__main__":
    unittest.main()
