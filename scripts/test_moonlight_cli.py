"""WIDE-18: ``moonlight gateway`` forwards its arguments transparently.

The documented example in :mod:`moonlight.cli` is
``python -m moonlight gateway --provider fake --port 4010``; an optional
``--`` separator must be dropped before the inner gateway parser runs.

Run with the validation venv (needs pymupdf/httpx)::

    .venv/bin/python scripts/test_moonlight_cli.py

No long-lived listener is started: the forwarding unit tests use a stub
gateway module, and the subprocess smoke test binds ``--port 0`` and stops the
server as soon as the ``ready`` line arrives.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
GATEWAY_TIMEOUT = 20


def _env() -> dict[str, str]:
    return {**os.environ, "PYTHONPATH": str(ROOT)}


def _run(*args: str, timeout: float = GATEWAY_TIMEOUT) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "moonlight", *args],
        cwd=ROOT,
        env=_env(),
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def _readline(stream, timeout: float) -> str:
    result: dict[str, str] = {}

    def target() -> None:
        result["line"] = stream.readline()

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join(timeout)
    return result.get("line", "")


class GatewayForwardingUnitTests(unittest.TestCase):
    """The top-level parser must hand the gateway argv over untouched."""

    def _capture(self, argv: list[str]) -> list[str]:
        seen: list[list[str]] = []

        def fake_main(args: list[str] | None = None) -> int:
            seen.append([] if args is None else list(args))
            return 0

        stub = types.ModuleType("moonlight.gateway")
        stub.main = fake_main
        from moonlight import cli

        with mock.patch.dict(sys.modules, {"moonlight.gateway": stub}):
            self.assertEqual(cli.main(argv), 0)
        self.assertEqual(len(seen), 1)
        return seen[0]

    def test_documented_example_is_forwarded_without_separator(self) -> None:
        self.assertEqual(
            self._capture(["gateway", "--provider", "fake", "--port", "4010"]),
            ["--provider", "fake", "--port", "4010"],
        )

    def test_optional_separator_is_stripped(self) -> None:
        self.assertEqual(
            self._capture(["gateway", "--", "--provider", "fake"]),
            ["--provider", "fake"],
        )

    def test_without_separator_keeps_help_for_inner_parser(self) -> None:
        self.assertEqual(self._capture(["gateway", "--help"]), ["--help"])
        self.assertEqual(self._capture(["gateway", "--", "--help"]), ["--help"])


class GatewayCLISubprocessTests(unittest.TestCase):
    """End-to-end checks through ``python -m moonlight``."""

    def test_help_after_separator(self) -> None:
        proc = _run("gateway", "--", "--help")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("usage: moonlight gateway", proc.stdout)
        self.assertIn("--provider", proc.stdout)
        self.assertIn("--port", proc.stdout)
        self.assertNotIn("unrecognized arguments", proc.stderr)

    def test_help_without_separator(self) -> None:
        proc = _run("gateway", "--help")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("--provider", proc.stdout)
        self.assertNotIn("unrecognized arguments", proc.stderr)

    def test_fake_provider_starts_with_port_zero(self) -> None:
        proc = subprocess.Popen(
            [sys.executable, "-m", "moonlight", "gateway", "--provider", "fake", "--port", "0"],
            cwd=ROOT,
            env=_env(),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            line = _readline(proc.stdout, GATEWAY_TIMEOUT)
            if not line:
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
                self.fail(f"gateway printed no ready line (rc={proc.returncode}): {proc.stderr.read()[-2000:]}")
            payload = json.loads(line)
            self.assertEqual(payload["event"], "ready", line)
            self.assertEqual(payload["provider"], "fake", line)
            self.assertTrue(payload["base_url"].startswith("http://127.0.0.1:"), line)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            proc.stdout.close()
            proc.stderr.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
