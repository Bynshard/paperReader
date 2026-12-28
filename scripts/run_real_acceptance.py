#!/usr/bin/env python3
"""Real translation acceptance driver (authorized core samples only).

Only passes the two explicitly authorized PDFs to the configured OpenCode Go /
DeepSeek endpoint via moonlight's loopback gateway.  No prompts/keys are written
to disk.  Run from the repository root with OPENCODE_MODEL, OPENCODE_BASE_URL
and OPENCODE_API_KEY set in the environment.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))

import pymupdf
from moonlight.corpus import load_manifest, sha256_file
from moonlight.engine import BabelDocEngine, EngineConfig
from moonlight.manifest import ArtifactWriter, BlockResult, review_rows, write_review_csv
from moonlight.validate import collect_environment, measure_output, translate_sample

AUTHORIZED = {
    "arxiv-1706.03762": str(ROOT / "corpus/raw/attn.pdf"),
    "arxiv-2409.19256": str(ROOT / "corpus/raw/hybridflow.pdf"),
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", default="real-translation-20261228-r2")
    parser.add_argument("--babeldoc-bin", default="/tmp/opencode/babeldoc-runtime/bin/babeldoc")
    parser.add_argument("--babeldoc-site", default="/tmp/opencode/babeldoc-runtime/site-packages")
    parser.add_argument("--no-ignore-cache", action="store_true")
    args = parser.parse_args(argv)

    run_id = args.run_id
    out = ROOT / "artifacts/validation" / run_id
    out.mkdir(parents=True, exist_ok=True)
    (out / "logs").mkdir(exist_ok=True)
    (out / "failures").mkdir(exist_ok=True)
    (out / "dependency-lock").mkdir(exist_ok=True)

    babeldoc_bin = Path(args.babeldoc_bin)
    babeldoc_site = Path(args.babeldoc_site)

    model = os.environ.get("OPENCODE_MODEL")
    upstream = os.environ.get("OPENCODE_BASE_URL")
    key_env = "OPENCODE_API_KEY"
    if not model or not upstream or not os.environ.get(key_env):
        raise SystemExit("missing OPENCODE_MODEL / OPENCODE_BASE_URL / OPENCODE_API_KEY")

    extra_args = [] if args.no_ignore_cache else ["--ignore-cache"]
    cfg = EngineConfig(
        model=model,
        upstream=upstream,
        key_env=key_env,
        provider="openai",
        qps=4,
        babeldoc_bin=str(babeldoc_bin),
        timeout_s=3600,
        extra_args=extra_args,
    )
    engine = BabelDocEngine(cfg)
    engine_info = engine.version_info()
    # Resolve installed BabelDOC version from the isolated runtime path.
    for meta in sorted(babeldoc_site.glob("babeldoc-*.dist-info/METADATA")):
        for line in meta.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.startswith("Version: "):
                engine_info["babeldoc"] = line.split(": ", 1)[1].strip()
                break
    if "0.6.2" not in str(engine_info.get("babeldoc")) or "0.6.2" not in str(engine_info.get("babeldoc_cli")):
        raise SystemExit(f"bad babeldoc runtime: {engine_info}")

    corpus = load_manifest(ROOT / "corpus/corpus.json")
    by_id = {s["id"]: s for s in corpus["samples"]}
    samples = []
    for sid, expected_path in AUTHORIZED.items():
        s = by_id[sid]
        actual = (ROOT / s["file"]).resolve()
        if str(actual) != expected_path:
            raise SystemExit(f"unexpected path for {sid}: {actual}")
        if not actual.is_file():
            raise SystemExit(f"missing sample: {actual}")
        digest = sha256_file(actual)
        if digest != s["source"]["sha256"]:
            raise SystemExit(f"SHA256 mismatch for {sid}: {digest} vs {s['source']['sha256']}")
        samples.append(s)

    req_file = ROOT / "scripts/babeldoc/requirements-win-py313.txt"
    env = collect_environment(model, upstream, engine_info, lock_dir=out / "dependency-lock")
    env["upstream"] = {
        "url": upstream,
        "host": upstream.split("/")[2] if "://" in upstream else upstream,
        "key_env": key_env,
        "credential_status": "configured_via_env (value not recorded)",
    }
    env["model"]["id"] = model
    env["model"]["provider"] = "openai-compatible (OpenCode Go / DeepSeek)"
    patch_script = ROOT / "scripts/babeldoc/apply_placeholder_patch.py"
    patch_file = ROOT / "scripts/babeldoc/patches/0001-preserve-placeholders.patch"
    env["babeldoc_runtime"] = {
        "cli": str(babeldoc_bin),
        "site_packages": str(babeldoc_site),
        "version": engine_info.get("babeldoc"),
        "cli_version": engine_info.get("babeldoc_cli"),
        "install_source": "scripts/babeldoc/requirements-win-py313.txt pinned closure (Linux pip --target, Python 3.12)",
        "requirements_file": str(req_file.relative_to(ROOT)),
        "requirements_sha256": sha256_file(req_file),
        "placeholder_patch": {
            "description": "validate/retry/restore formula and citation placeholders in BabelDOC 0.6.2",
            "script": str(patch_script.relative_to(ROOT)),
            "script_sha256": sha256_file(patch_script),
            "diff": str(patch_file.relative_to(ROOT)),
            "diff_sha256": sha256_file(patch_file),
        },
        "ignore_cache": not args.no_ignore_cache,
    }
    env["scope"] = {
        "run_id": run_id,
        "authorized_samples": list(AUTHORIZED.values()),
        "sent_to_external_service": list(AUTHORIZED.values()),
        "notes": "Only the two authorized PDFs are sent to the configured model service; edge cases and range probes are not run.",
    }
    (out / "environment.json").write_text(json.dumps(env, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Runtime distribution lock
    dists = []
    for meta in sorted(babeldoc_site.glob("*.dist-info/METADATA")):
        name = version = None
        for line in meta.read_text(encoding="utf-8", errors="replace").splitlines():
            if not name and line.startswith("Name: "):
                name = line.split(": ", 1)[1].strip()
            elif not version and line.startswith("Version: "):
                version = line.split(": ", 1)[1].strip()
            if name and version:
                break
        if name:
            dists.append({"name": name, "version": version})
    (out / "dependency-lock/babeldoc-runtime-distributions.json").write_text(
        json.dumps(dists, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    req_dest = out / "dependency-lock/requirements-babeldoc-pinned.txt"
    req_dest.write_text(req_file.read_text(encoding="utf-8"), encoding="utf-8")
    (out / "dependency-lock/runtime-paths.json").write_text(
        json.dumps(
            {
                "babeldoc_cli": str(babeldoc_bin),
                "site_packages": str(babeldoc_site),
                "python": sys.executable,
                "python_version": sys.version,
                "pymupdf": pymupdf.__version__,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    sample_record = {
        "run_id": run_id,
        "authorized_external_samples": [
            {
                "id": s["id"],
                "title": s["title"],
                "path": s["file"],
                "sha256": s["source"]["sha256"],
                "bytes": Path(s["file"]).stat().st_size,
                "pages_total": s["pages_total"],
                "selected_pages_annotated": [p + 1 for p in s.get("selected_pages", [])],
                "source": s["source"],
            }
            for s in samples
        ],
    }
    (out / "corpus.json").write_text(json.dumps(sample_record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (out / "samples.sha256.json").write_text(
        json.dumps(
            {
                s["id"]: {
                    "path": s["file"],
                    "sha256": sha256_file(s["file"]),
                    "bytes": Path(s["file"]).stat().st_size,
                }
                for s in samples
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    writer = ArtifactWriter(out)
    results = []
    runs = []
    commands = {
        "babeldoc_install": (
            "python3 -m pip install --target /tmp/opencode/babeldoc-runtime/site-packages "
            "--no-cache-dir -r scripts/babeldoc/requirements-win-py313.txt"
        ),
        "babeldoc_patch": (
            "python3 scripts/babeldoc/apply_placeholder_patch.py "
            "--site-packages /tmp/opencode/babeldoc-runtime/site-packages"
        ),
        "babeldoc_version": f"{babeldoc_bin} --version",
        "gateway": (
            f"{sys.executable} -m moonlight.gateway --upstream {upstream} "
            f"--model {model} --key-env {key_env} --provider openai --log <outdir>/gateway-usage.jsonl"
        ),
        "translations": [],
        "driver": f"{sys.executable} scripts/run_real_acceptance.py --run-id {run_id}",
    }

    started_all = time.time()
    for sample in samples:
        outdir = out / "outputs" / sample["id"]
        print(f"[run] translating {sample['id']} ({sample['file']}) -> {outdir}", flush=True)
        t0 = time.time()

        def progress(ev):
            print(f"[{sample['id']}] {json.dumps(ev, ensure_ascii=False)}", flush=True)

        result, run = translate_sample(sample, outdir, engine, pages=None, reuse=False, progress=progress)
        runs.append(run.to_dict())
        cmd = " ".join(
            engine.build_command(sample["file"], outdir, "http://127.0.0.1:<port>/v1", "<gateway-token>", None)
        )
        commands["translations"].append({"sample_id": sample["id"], "command": cmd})
        entry = {
            "sample_id": sample["id"],
            "selected_pages": [p + 1 for p in sample.get("selected_pages", [])],
            "status": result["status"],
            "elapsed_s": result.get("elapsed_s"),
            "log": str(Path(result.get("log", "")).relative_to(ROOT)) if result.get("log") else None,
            "usage": run.usage,
            "pages_requested": run.pages_requested,
            "returncode": result.get("returncode"),
        }
        if result.get("log") and Path(result["log"]).exists():
            dest = out / "logs" / f"{sample['id']}.babeldoc.log"
            dest.write_text(Path(result["log"]).read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
        if result.get("outputs"):
            for output_path in result["outputs"]:
                p = Path(output_path)
                entry.setdefault("outputs", []).append(
                    {
                        "path": str(p.relative_to(ROOT)),
                        "bytes": p.stat().st_size if p.exists() else None,
                        "sha256": sha256_file(p) if p.exists() else None,
                    }
                )
        if result["status"] != "completed" or not result.get("outputs"):
            entry["error"] = result.get("error") or f'status={result.get("status")}'
            writer.write_json(f"failures/{sample['id']}.json", entry)
            results.append(entry)
            print(f"[run] FAILED {sample['id']}: {entry['error']}", flush=True)
            continue
        output = Path(result["outputs"][0])
        print(
            f"[run] translate ok in {round(time.time() - t0, 1)}s: {output.name} "
            f"({output.stat().st_size} bytes)",
            flush=True,
        )
        measured = measure_output(sample, output, writer, dpi=110)
        if "error" in measured:
            entry["status"] = "failed"
            entry.update(measured)
            writer.write_json(f"failures/{sample['id']}.json", entry)
            print(f"[run] MEASURE FAILED {sample['id']}: {measured}", flush=True)
        else:
            entry["output_name"] = output.name
            entry["analysis"] = measured["analysis"]
            print(
                f"[run] metrics {sample['id']}: geometry_ok={measured['analysis']['geometry']['ok']} "
                f"coverage={measured['analysis']['overall']['coverage']} "
                f"blocks={measured['analysis']['overall']['required_blocks']}",
                flush=True,
            )
        results.append(entry)

    writer.write_jsonl("runs.jsonl", runs)
    writer.write_json("commands.json", commands)
    writer.write_json("metrics.base.json", {"samples": results, "runs": runs, "scope": env["scope"]})
    blocks = [b for r in results if r.get("analysis") for b in r["analysis"]["blocks"]]
    write_review_csv(out / "review.csv", review_rows([BlockResult(**b) for b in blocks]))

    print(
        json.dumps(
            {
                "run_id": run_id,
                "elapsed_s": round(time.time() - started_all, 1),
                "results": [
                    {
                        "sample_id": r["sample_id"],
                        "status": r["status"],
                        "elapsed_s": r.get("elapsed_s"),
                        "outputs": r.get("outputs"),
                        "coverage": (r.get("analysis") or {}).get("overall", {}).get("coverage"),
                        "geometry_ok": (r.get("analysis") or {}).get("geometry", {}).get("ok"),
                        "usage": r.get("usage"),
                    }
                    for r in results
                ],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
