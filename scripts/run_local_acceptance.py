#!/usr/bin/env python3
"""Run the full local acceptance matrix and write reproducible evidence.

No remote model/BabelDOC/cloud endpoints are contacted. Reports are written
under artifacts/validation/<run-id>/ with logs, commands, environment,
sample SHA256 values and PASS/FAIL/NOT_RUN statuses.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_command(name: str, command: list[str], log_path: Path, env: dict[str, str], timeout: int = 1200) -> dict:
    started = time.perf_counter()
    with open(log_path, "w", encoding="utf-8") as log:
        log.write("+ " + " ".join(command) + "\n\n")
        log.flush()
        try:
            completed = subprocess.run(command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=timeout)
            code = completed.returncode
            error = ""
        except subprocess.TimeoutExpired:
            code = 124
            error = f"timeout after {timeout}s"
            log.write(f"\n{error}\n")
        except Exception as exc:  # noqa: BLE001
            code = 1
            error = f"{type(exc).__name__}: {exc}"
            log.write(f"\n{error}\n")
    record = {
        "name": name,
        "command": command,
        "exit_code": code,
        "seconds": round(time.perf_counter() - started, 3),
        "status": "pass" if code == 0 else "fail",
        "log": str(log_path.relative_to(ROOT)),
    }
    if error:
        record["error"] = error
    return record


def environment_info() -> dict:
    def version(command: list[str]) -> str:
        try:
            return subprocess.check_output(command, cwd=ROOT, text=True, stderr=subprocess.STDOUT).strip().splitlines()[0]
        except Exception as exc:  # noqa: BLE001
            return f"unavailable: {exc}"
    def git(*args: str) -> str:
        try:
            return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()
        except Exception as exc:  # noqa: BLE001
            return f"unavailable: {exc}"
    mem = None
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemTotal:"):
                mem = int(line.split()[1]) * 1024
                break
    except OSError:
        pass
    cpu = ""
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.lower().startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except OSError:
        pass
    lock = ROOT / "app/package-lock.json"
    cargo_lock = ROOT / "core/Cargo.lock"
    return {
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "platform": platform.platform(),
        "machine": platform.machine(),
        "cpu_model": cpu,
        "logical_cpus": os.cpu_count(),
        "memory_bytes": mem,
        "python": sys.version,
        "python_executable": sys.executable,
        "node": version(["node", "--version"]),
        "npm": version(["npm", "--version"]),
        "cargo": version(["cargo", "--version"]),
        "git_head": git("rev-parse", "HEAD"),
        "git_status_short": git("status", "--short"),
        "git_diff_sha256": hashlib.sha256(subprocess.check_output(["git", "diff", "HEAD"], cwd=ROOT)).hexdigest(),
        "core_release_binary": str((ROOT / "core/target/release/moonlight-core").relative_to(ROOT)),
        "core_release_sha256": sha256(ROOT / "core/target/release/moonlight-core"),
        "app_package_lock_sha256": sha256(lock) if lock.exists() else None,
        "core_cargo_lock_sha256": sha256(cargo_lock) if cargo_lock.exists() else None,
        "credentials": "not recorded; remote model and BabelDOC services were not called",
    }


def corpus_info(run_dir: Path) -> dict:
    items = []
    for relative, note in [
        ("corpus/raw/attn.pdf", "arXiv 1706.03762 frozen real sample; hash only in git-tracked evidence"),
        ("corpus/raw/hybridflow.pdf", "arXiv 2409.19256 frozen real sample; hash only in git-tracked evidence"),
    ]:
        path = ROOT / relative
        if path.exists():
            items.append({"path": relative, "bytes": path.stat().st_size, "sha256": sha256(path), "source": note})
    generated_notes = {
        "complex-layout.pdf": "Synthetic 2-page fixture with two columns, affiliation metadata, display formula, table, figure/table/algorithm captions, algorithm lines and references.",
        "multipage-ranges.pdf": "Synthetic 12-page fixture with unique page markers for ranges and cross-page annotation checks.",
        "rotated-cropbox.pdf": "Synthetic page with /Rotate 90 and non-zero CropBox.",
        "narrow-column.pdf": "Synthetic narrow-column long English text.",
        "scanned-page.pdf": "Synthetic raster-only page with no text layer.",
        "encrypted.pdf": "Synthetic AES-256 password-protected PDF; rejected explicitly.",
        "corrupt.pdf": "Truncated PDF header/trailer; rejected explicitly.",
    }
    for name, note in generated_notes.items():
        path = ROOT / "samples/generated" / name
        if path.exists():
            record = {"path": f"samples/generated/{name}", "bytes": path.stat().st_size, "sha256": sha256(path), "source": note}
            if name.endswith(".pdf"):
                try:
                    import pymupdf
                    with pymupdf.open(path) as doc:
                        record["pages"] = doc.page_count
                        record["encrypted"] = bool(doc.needs_pass)
                except Exception:
                    record["open"] = "rejected"
            items.append(record)
    return {
        "note": "All samples are local; synthetic fixtures only verify edge behavior, not real-paper translation semantic quality.",
        "items": items,
        "generator_scripts": ["samples/make_edge_cases.py", "samples/make_acceptance_fixtures.py", "scripts/stress_pdfs.py"],
        "output_screenshots": "Rendered synthetic fixture previews in screenshots/ are for manual inspection; no real translation quality claim.",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", default="local-acceptance-20261228")
    args = parser.parse_args()
    run_dir = ROOT / "artifacts/validation" / args.run_id
    logs = run_dir / "logs"
    checks_dir = run_dir / "checks"
    for directory in (logs, checks_dir, run_dir / "outputs", run_dir / "failures", run_dir / "screenshots", run_dir / "dependency-lock"):
        directory.mkdir(parents=True, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if not k.startswith("MOONLIGHT_")}
    # Never allow local credentials into child tests or captured logs.
    for key in list(env):
        if re.search(r"(^|_)(API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS)$", key, re.I) or key in {"DEEPSEEK_API_KEY", "OPENAI_API_KEY"}:
            env.pop(key, None)
    env["PYTHONPATH"] = str(ROOT)
    python = str(ROOT / ".venv/bin/python")

    commands = [
        ("rust_tests", ["cargo", "test", "--manifest-path", "core/Cargo.toml", "--locked"]),
        ("frontend_tests", ["npm", "--prefix", "app", "test"]),
        ("frontend_build", ["npm", "--prefix", "app", "run", "build"]),
        ("validate_project", [python, "scripts/validate_project.py", "--report", str(run_dir / "project-checks.json")]),
        ("release_reliability", [python, "scripts/test_release_reliability.py"]),
        ("desktop_pdf_versions", [python, "scripts/test_desktop_pdf_versions.py"]),
        ("validation_gates", [python, "scripts/test_validation_gates.py"]),
        ("fuzz_pdf_parsing", [python, "scripts/fuzz_pdf_parsing.py", "--seed", "20261204", "--cases", "256", "--report", str(run_dir / "fuzz-pdf.json")]),
        ("complex_pdf_fixtures", [python, "scripts/test_complex_pdf_fixtures.py", "--report", str(run_dir / "complex-pdf.json")]),
        ("offline_ocr", ["node", "scripts/test_offline_ocr.cjs", str(run_dir / "offline-ocr.json")]),
        ("moonlight_cli", [python, "scripts/test_moonlight_cli.py"]),
        ("zotero_migration", [python, "scripts/test_zotero_migration.py", "--report", str(run_dir / "zotero-migration.json")]),
        ("responsiveness", [python, "scripts/test_responsiveness.py"]),
        ("smoke_library", [python, "scripts/smoke_library.py"]),
        ("audit_failure_paths", [python, "scripts/audit_failure_paths.py", "--enforce", "--report", str(run_dir / "failure-paths.json")]),
        ("audit_ai_context", [python, "scripts/audit_ai_context.py", "--enforce", "--report", str(run_dir / "ai-context.json")]),
        ("cloud_sync", [python, "scripts/test_cloud_sync.py", "--report", str(run_dir / "cloud-sync.json")]),
        ("browser_extension_package", [python, "scripts/package_browser_extension.py"]),
        ("scale_10k_reuse", [python, "scripts/benchmark_library.py", "--work-dir", "/tmp/moonlight-scale-10k", "--reuse", "--report", str(run_dir / "scale-10k.json")]),
        ("batch_ops_10k", [python, "scripts/benchmark_batch_ops.py", "--work-dir", "/tmp/moonlight-scale-10k", "--report", str(run_dir / "batch-ops.json")]),
    ]
    # Render fixture previews for manual inspection; these are evidence only.
    try:
        import pymupdf
        for name in ("complex-layout.pdf", "multipage-ranges.pdf", "rotated-cropbox.pdf", "narrow-column.pdf"):
            with pymupdf.open(ROOT / "samples/generated" / name) as doc:
                doc[0].get_pixmap(dpi=100).save(run_dir / "screenshots" / f"{name.replace('.pdf','.png')}")
    except Exception:
        pass

    results = []
    for name, command in commands:
        print(f"RUN {name}: {' '.join(command)}", flush=True)
        record = run_command(name, command, logs / f"{name}.log", env)
        # Extracted unittest/runtime summaries are stored as a compact artifact too.
        record["report_files"] = []
        (checks_dir / f"{name}.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        results.append(record)
        print(f"  -> {record['status']} ({record['seconds']}s)", flush=True)
        # Stop only on required test failures; continue to write all logs? Fail-fast
        # is NOT used for local acceptance so every item gets an explicit record.
    # Collect known report artifacts.
    report_map = {
        "project-checks.json": run_dir / "project-checks.json",
        "scale-10k.json": run_dir / "scale-10k.json",
        "batch-ops.json": run_dir / "batch-ops.json",
        "complex-pdf.json": run_dir / "complex-pdf.json",
        "offline-ocr.json": run_dir / "offline-ocr.json",
        "fuzz-pdf.json": run_dir / "fuzz-pdf.json",
        "zotero-migration.json": run_dir / "zotero-migration.json",
        "failure-paths.json": run_dir / "failure-paths.json",
        "ai-context.json": run_dir / "ai-context.json",
        "cloud-sync.json": run_dir / "cloud-sync.json",
    }
    owners = {
        "project-checks.json": "validate_project", "scale-10k.json": "scale_10k_reuse",
        "batch-ops.json": "batch_ops_10k", "complex-pdf.json": "complex_pdf_fixtures",
        "offline-ocr.json": "offline_ocr", "fuzz-pdf.json": "fuzz_pdf_parsing",
        "zotero-migration.json": "zotero_migration", "failure-paths.json": "audit_failure_paths",
        "ai-context.json": "audit_ai_context", "cloud-sync.json": "cloud_sync",
    }
    for name, path in report_map.items():
        if path.exists():
            for record in results:
                if owners.get(name) == record["name"]:
                    record["report_files"].append(str(path.relative_to(ROOT)))
    # Dependency lock evidence.
    for relative in ["core/Cargo.toml", "core/Cargo.lock", "app/package.json", "app/package-lock.json", "requirements-validation.txt", "scripts/babeldoc/requirements-win-py313.txt"]:
        source = ROOT / relative
        if source.exists():
            target = run_dir / "dependency-lock" / relative.replace("/", "__")
            shutil.copy2(source, target)
    (run_dir / "environment.json").write_text(json.dumps(environment_info(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (run_dir / "corpus.json").write_text(json.dumps(corpus_info(run_dir), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    commands_script = "#!/bin/sh\nset -eu\ncd " + str(ROOT) + "\n" + "\n".join(" ".join(command) for _, command in commands) + "\n"
    (run_dir / "commands.sh").write_text(commands_script, encoding="utf-8")
    (run_dir / "commands.sh").chmod(0o755)
    not_run = [
        {"name": "real_model_quality_and_remote_babeldoc", "status": "not_run", "reason": "No paid/remote model credentials may be used; paper content must not be sent to external services; real BabelDOC translation quality and semantic coverage remain unreviewed."},
        {"name": "linux_release_package_launch", "status": "not_run", "reason": "Electron binary distribution is absent from app/node_modules and network download is blocked in this environment (package:linux failed at @electron/get fetch timeout); staging script syntax and vendored OCR assets were verified."},
        {"name": "electron_desktop_gui_e2e", "status": "not_run", "reason": "No Electron binary and no X/Wayland display/Xvfb available; prior historical report is not treated as a fresh run."},
        {"name": "windows_installer_sandbox", "status": "not_run", "reason": "Windows x64 installer/runtime artifacts and Windows host are unavailable in this Linux container."},
        {"name": "real_cloud_providers", "status": "not_run", "reason": "No real Nutstore/Qiniu/OSS accounts; local authenticated WebDAV/Moto S3 rclone round-trips were run instead."},
        {"name": "real_zotero_library", "status": "not_run", "reason": "No user-provided real Zotero library; synthetic official-schema fixture including WAL/SHM/linked/repeat migrations was run instead."},
        {"name": "real_browser_extension_host_and_login_sites", "status": "not_run", "reason": "No real Chrome/Edge browser session or publisher login site; extension loopback protocol and extraction unit tests + zip packaging were run."},
        {"name": "manual_visual_semantic_review", "status": "not_run", "reason": "Synthetic fixture screenshots rendered for manual inspection; human review of real publisher PDFs/formulas/tables/rotated scans and real translation quality is not performed here."},
        {"name": "windows_babeldoc_bundling", "status": "not_run", "reason": "prepare_babeldoc.py requires Windows host and downloads/installs Windows Python wheels; tools/windows/babeldoc is absent in this Linux environment."},
    ]
    summary = {
        "run_id": args.run_id,
        "date": datetime.now(timezone.utc).isoformat(),
        "scope": "Local-only acceptance: real Rust/SQLite/Node/Python, synthetic fixtures, local OCR, fake translation engine and loopback network only; no paper content or credentials sent externally.",
        "local_status": "pass" if all(r["status"] == "pass" for r in results) else "fail",
        "checks": results,
        "not_run": not_run,
        "evidence": {
            "environment": "environment.json",
            "corpus_sha256": "corpus.json",
            "scale_10k": "scale-10k.json",
            "batch_ops_10k": "batch-ops.json",
            "complex_pdf": "complex-pdf.json",
            "offline_ocr": "offline-ocr.json",
            "fuzz_pdf": "fuzz-pdf.json",
            "logs": "logs/",
            "per_check": "checks/",
        },
    }
    (run_dir / "checks.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    metrics = {}
    for label, file in [("scale_10k", "scale-10k.json"), ("batch_ops_10k", "batch-ops.json"), ("complex_pdf", "complex-pdf.json"), ("offline_ocr", "offline-ocr.json")]:
        path = run_dir / file
        if path.exists():
            try:
                metrics[label] = json.loads(path.read_text(encoding="utf-8"))
            except ValueError:
                pass
    (run_dir / "metrics.json").write_text(json.dumps({"scope": summary["scope"], "measurements": metrics, "checks": results}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"local_status": summary["local_status"], "checks": [(r["name"], r["status"]) for r in results], "report": str(run_dir / "checks.json")}, ensure_ascii=False, indent=2))
    return 0 if summary["local_status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
