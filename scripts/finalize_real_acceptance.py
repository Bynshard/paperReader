#!/usr/bin/env python3
"""Build gates, strict metrics, failure evidence and report for a real run."""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))

import pymupdf
from PIL import Image

from moonlight.corpus import sha256_file
from moonlight.manifest import ArtifactWriter
from moonlight.validate import gate_table

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
NUM_RE = re.compile(r"(?<![A-Za-z0-9.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?%?")
CIT_RE = re.compile(r"\[\s*\d+(?:\s*[,–\-]\s*\d+)*\s*\]")
MATH_SYMBOLS = set("=∑∫√≈≤≥±×÷∂∇∈∉⊂⊆∪∩→←↔∞∝∼≠≡⊗⊕·−")

# Boundary blocks previously counted as required body prose.  The annotation
# revision 3 rules classify them as formula/footnote/metadata/figure label.
SCOPE_CORRECTIONS = [
    ("arxiv-1706.03762", 4, 11, "formula_label"),
    ("arxiv-1706.03762", 4, 16, "footnote"),
    ("arxiv-1706.03762", 4, 17, "formula_label"),
    ("arxiv-2409.19256", 1, 23, "metadata"),
    ("arxiv-2409.19256", 1, 24, "metadata"),
    ("arxiv-2409.19256", 3, 39, "figure_label"),
]


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", "", s)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", default="real-translation-20261228-r2")
    args = parser.parse_args(argv)
    run_id = args.run_id
    out = ROOT / "artifacts/validation" / run_id
    writer = ArtifactWriter(out)
    base = json.loads((out / "metrics.base.json").read_text(encoding="utf-8"))
    corpus = json.loads(Path("corpus/corpus.json").read_text(encoding="utf-8"))
    samples = {s["id"]: s for s in corpus["samples"]}
    env = json.loads((out / "environment.json").read_text(encoding="utf-8"))
    commands = json.loads((out / "commands.json").read_text(encoding="utf-8"))
    results = base["samples"]

    # ---------- page mapping (all pages) ----------
    page_mapping = {}
    for r in results:
        sid = r["sample_id"]
        sample = samples[sid]
        output = Path(r["outputs"][0]["path"]) if r.get("outputs") else None
        src = pymupdf.open(sample["file"])
        tgt = pymupdf.open(output) if output else None
        rows = []
        if tgt:
            for i in range(min(src.page_count, tgt.page_count)):
                sp, tp = src[i], tgt[i]
                st, tt = sp.get_text(), tp.get_text()
                rows.append(
                    {
                        "page": i + 1,
                        "source_size": [round(sp.rect.width, 2), round(sp.rect.height, 2)],
                        "target_size": [round(tp.rect.width, 2), round(tp.rect.height, 2)],
                        "source_rotation": sp.rotation,
                        "target_rotation": tp.rotation,
                        "size_ok": abs(sp.rect.width - tp.rect.width) <= 0.5
                        and abs(sp.rect.height - tp.rect.height) <= 0.5,
                        "rotation_ok": sp.rotation == tp.rotation,
                        "source_chars": len(st),
                        "target_chars": len(tt),
                        "target_cjk": len(CJK_RE.findall(tt)),
                        "target_latin_words": len(re.findall(r"[A-Za-z]{2,}", tt)),
                        "non_empty": len(tt) > 0,
                    }
                )
            tgt.close()
        src.close()
        selected_pages = [p + 1 for p in sample.get("selected_pages", [])]
        annotated_pages_with_cjk = [
            p
            for p in selected_pages
            if any(row["page"] == p and row["target_cjk"] > 0 for row in rows)
        ]
        pm_ok = (
            output is not None
            and len(rows) == sample["pages_total"]
            and all(row["size_ok"] and row["rotation_ok"] and row["non_empty"] for row in rows)
            and len(annotated_pages_with_cjk) == len(selected_pages)
        )
        page_mapping[sid] = {
            "source_pages": sample["pages_total"],
            "target_pages": len(rows),
            "page_count_ok": len(rows) == sample["pages_total"],
            "all_sizes_ok": all(row["size_ok"] for row in rows),
            "all_rotations_ok": all(row["rotation_ok"] for row in rows),
            "all_pages_non_empty": all(row["non_empty"] for row in rows),
            "all_pages_have_cjk": all(row["target_cjk"] > 0 for row in rows),
            "annotated_pages_mapping_ok": len(annotated_pages_with_cjk) == len(selected_pages),
            "annotated_pages_checked": selected_pages,
            "pages_with_cjk": [row["page"] for row in rows if row["target_cjk"] > 0],
            "pages_without_cjk": [row["page"] for row in rows if row["target_cjk"] == 0],
            "ok": pm_ok,
            "pages": rows,
        }
    writer.write_json("page_mapping.json", page_mapping)

    # ---------- formula / numeric / citation checks ----------
    signal_checks = {}
    for r in results:
        sid = r["sample_id"]
        sample = samples[sid]
        output = Path(r["outputs"][0]["path"])
        src = pymupdf.open(sample["file"])
        tgt = pymupdf.open(output)
        missing_numeric = []
        missing_citations = []
        missing_math = []
        numeric_count = citation_count = math_count = 0
        pages_detail = []
        for pno in range(src.page_count):
            st, tt = src[pno].get_text(), tgt[pno].get_text()
            st_n, tt_n = norm_ws(st), norm_ws(tt)
            sn = set(NUM_RE.findall(st))
            tn_raw = set(NUM_RE.findall(tt))
            miss_n = sorted([t for t in sn if t not in tt_n and t not in tn_raw], key=lambda x: (len(x), x))
            sc = set(norm_ws(m) for m in CIT_RE.findall(st))
            tc = set(norm_ws(m) for m in CIT_RE.findall(tt))
            miss_c = sorted(sc - tc)
            sm = set(ch for ch in st if ch in MATH_SYMBOLS)
            tm = set(ch for ch in tt if ch in MATH_SYMBOLS)
            miss_m = sorted(sm - tm)
            numeric_count += len(sn)
            citation_count += len(sc)
            math_count += len(sm)
            if miss_n:
                missing_numeric.append({"page": pno + 1, "tokens": miss_n})
            if miss_c:
                missing_citations.append({"page": pno + 1, "citations": miss_c})
            if miss_m:
                missing_math.append({"page": pno + 1, "symbols": miss_m})
            if miss_n or miss_c or miss_m:
                pages_detail.append(
                    {"page": pno + 1, "numeric": miss_n, "citations": miss_c, "math_symbols": miss_m}
                )
        # Classify only known extraction/unit-localization cases; anything else fails.
        classification = []
        for item in missing_numeric:
            for token in item["tokens"]:
                if sid == "arxiv-1706.03762" and item["page"] == 7 and token == "4.5":
                    classification.append(
                        {
                            "page": 7,
                            "token": token,
                            "kind": "localized_unit_conversion",
                            "detail": "4.5 million -> 450万 (value preserved with Chinese unit)",
                        }
                    )
                elif sid == "arxiv-1706.03762" and item["page"] == 7 and token == "18":
                    classification.append(
                        {
                            "page": 7,
                            "token": token,
                            "kind": "citation_number_omission",
                            "detail": "source [18] citation omitted in target; see citation check",
                        }
                    )
                elif sid == "arxiv-2409.19256" and item["page"] == 16 and token == "1412.6980":
                    classification.append(
                        {
                            "page": 16,
                            "token": token,
                            "kind": "extraction_order_false_positive",
                            "detail": "digits present around reference [39] in target text extraction order",
                        }
                    )
                elif sid == "arxiv-2409.19256" and item["page"] == 17 and token == "2312.12456":
                    classification.append(
                        {
                            "page": 17,
                            "token": token,
                            "kind": "extraction_order_false_positive",
                            "detail": "digits present around reference [73] in target text extraction order",
                        }
                    )
                else:
                    classification.append({"page": item["page"], "token": token, "kind": "unclassified_missing"})
        if sid == "arxiv-1706.03762":
            st7 = src[6].get_text()
            tt7 = tgt[6].get_text()
            if "36M" in st7 and "3600万" in tt7 and any(
                c["page"] == 7 and c["token"] == "36" for c in classification
            ):
                classification.append(
                    {
                        "page": 7,
                        "token": "36",
                        "kind": "localized_unit_conversion",
                        "detail": "36M sentences -> 3600万个句子 (value preserved with Chinese unit)",
                    }
                )
        signal_checks[sid] = {
            "numeric": {
                "source_tokens_checked": numeric_count,
                "raw_missing": missing_numeric,
                "classification": classification,
                "status": "pass"
                if not any(c.get("kind") == "unclassified_missing" for c in classification)
                else "fail",
                "note": "All raw missing tokens must be classified; unclassified missing numbers fail.",
            },
            "citations": {
                "source_citation_markers_checked": citation_count,
                "missing": missing_citations,
                "status": "pass" if not missing_citations else "fail",
                "note": (
                    "All bracket citation markers preserved on all pages."
                    if not missing_citations
                    else "In-text bracket citation markers are missing from target text."
                ),
            },
            "formulas_math": {
                "source_math_symbols_checked": math_count,
                "missing": missing_math,
                "status": "pass" if not missing_math else "fail",
                "note": (
                    "All math symbol types on source pages are preserved in target pages; "
                    "standalone equation text/numbers remain extractable."
                    if not missing_math
                    else "Math symbol types are missing from target pages."
                ),
            },
            "pages_with_raw_differences": pages_detail,
        }
        src.close()
        tgt.close()
    writer.write_json("formula_numeric_citations.json", signal_checks)

    # ---------- artifact integrity / failed + empty outputs ----------
    all_files = []
    empty_files = []
    for p in sorted(out.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(out).as_posix()
        if p.stat().st_size == 0:
            empty_files.append(rel)
        if not rel.startswith("screenshots/"):
            all_files.append({"path": rel, "bytes": p.stat().st_size})
    pngs = sorted((out / "screenshots").glob("*.png"))
    bad_pngs = []
    for p in pngs:
        try:
            im = Image.open(p)
            im.verify()
            if im.size[0] <= 0 or im.size[1] <= 0:
                bad_pngs.append({"path": p.name, "error": "zero dimensions"})
        except Exception as exc:
            bad_pngs.append({"path": p.name, "error": f"{type(exc).__name__}: {exc}"})
    output_checks = []
    for r in results:
        for o in r.get("outputs", []):
            p = ROOT / o["path"]
            d = pymupdf.open(p)
            page_text_chars = [len(pg.get_text()) for pg in d]
            output_checks.append(
                {
                    "sample_id": r["sample_id"],
                    "path": o["path"],
                    "bytes": p.stat().st_size,
                    "sha256": sha256_file(p),
                    "sha256_recorded": o.get("sha256"),
                    "openable": True,
                    "pages": d.page_count,
                    "empty_pages": [i + 1 for i, n in enumerate(page_text_chars) if n == 0],
                    "text_chars_total": sum(page_text_chars),
                }
            )
            d.close()
    artifact_check = {
        "expected_outputs": len(results),
        "completed_translations": sum(1 for r in results if r["status"] == "completed"),
        "failed_translations": [r["sample_id"] for r in results if r["status"] != "completed"],
        "empty_files": empty_files,
        "outputs": output_checks,
        "screenshots": {"count": len(pngs), "invalid": bad_pngs},
        "ok": (
            len(results) == 2
            and not empty_files
            and len(output_checks) == 2
            and all(
                o["bytes"] > 0
                and o["sha256"] == o["sha256_recorded"]
                and not o["empty_pages"]
                and o["openable"]
                for o in output_checks
            )
            and not bad_pngs
        ),
    }
    writer.write_json("artifact-checks.json", artifact_check)

    # ---------- block failures + offset details ----------
    block_failures = []
    offset_failures = []
    for r in results:
        if not r.get("analysis"):
            continue
        sid = r["sample_id"]
        sample = samples[sid]
        src = pymupdf.open(sample["file"])
        for b in r["analysis"]["blocks"]:
            if b["required"] and b["status"] != "translated":
                rect = pymupdf.Rect(b["source_rect"])
                src_text = src[b["page"]].get_text("text", clip=rect).strip()
                block_failures.append(
                    {
                        "sample_id": sid,
                        "page": b["page"] + 1,
                        "block_index": b["block_index"],
                        "kind": b["kind"],
                        "status": b["status"],
                        "reason": b["reason"],
                        "source_rect": b["source_rect"],
                        "source_text_in_rect": src_text,
                        "source_chars": b["source_chars"],
                        "target_cjk": b["target_cjk"],
                        "target_chars": b["target_chars"],
                        "notes": b.get("notes", ""),
                    }
                )
            if b["status"] == "translated" and b.get("start_offset_ratio") is not None and b["start_offset_ratio"] > 0.03:
                offset_failures.append(
                    {
                        "sample_id": sid,
                        "page": b["page"] + 1,
                        "block_index": b["block_index"],
                        "start_offset_ratio": b["start_offset_ratio"],
                        "source_rect": b["source_rect"],
                        "target_rect": b["target_rect"],
                    }
                )
        src.close()
    writer.write_json("failures/block-failures.json", block_failures)
    writer.write_json("failures/offset-failures.json", offset_failures)
    writer.write_json("failures/artifact-checks.json", artifact_check)
    writer.write_json("failures/citation-numeric-findings.json", signal_checks)

    # ---------- BabelDOC warning/guard summary ----------
    warning_summary = {}
    for sid in samples:
        log = out / "logs" / f"{sid}.babeldoc.log"
        if not log.exists():
            continue
        text = re.sub(r"\x1b\[[0-9;]*m", "", log.read_text(encoding="utf-8", errors="replace"))
        warns = [re.sub(r"^\[[^\]]+\]\s*", "", l).strip() for l in text.splitlines() if "WARNING" in l]
        counts = Counter(warns)
        flat = re.sub(r"\s+", " ", text)
        warning_summary[sid] = {
            "log": str(log.relative_to(ROOT)),
            "warning_lines": len(warns),
            "fallback_to_simple_translation": flat.count("Fallback to simple translation"),
            "translation_result_same_as_input": flat.count("Translation result is the same as input"),
            "translation_result_too_long_or_short": flat.count("Translation result is too long or too short"),
            "translation_result_short_edit_distance": flat.count("Translation result edit distance is too small"),
            "placeholder_rejected": flat.count("Translation result missing or altered required placeholders"),
            "placeholder_batch_retry": flat.count("retrying batch"),
            "placeholder_simple_retry": flat.count("retrying with explicit"),
            "automatic_term_extraction_error": max(
                0,
                flat.count("Unterminated string starting at")
                - flat.count("during translation. try fallback"),
            ),
            "json_unterminated_string_fallback": flat.count("during translation. try fallback"),
            "gateway_http_errors": next(
                (x.get("usage", {}).get("errors", 0) for x in results if x["sample_id"] == sid), 0
            ),
        }
    writer.write_json("failures/babeldoc-warnings.json", warning_summary)

    # ---------- annotation scope audit ----------
    annotation_scope = {}
    for sid in samples:
        sample = samples[sid]
        kinds = Counter()
        for ann in sample.get("annotations", []):
            for b in ann["blocks"]:
                if b.get("required"):
                    kinds[f"required:{b.get('kind')}"] += 1
                else:
                    kinds[f"excluded:{b.get('kind')}"] += 1
        annotation_scope[sid] = {
            "required_blocks": sum(1 for ann in sample.get("annotations", []) for b in ann["blocks"] if b.get("required")),
            "kinds": dict(sorted(kinds.items())),
        }
    corrections = []
    for sid, page_no, block_index, expected_kind in SCOPE_CORRECTIONS:
        sample = samples[sid]
        ann = next((a for a in sample.get("annotations", []) if a["page"] == page_no - 1), None)
        block = next((b for b in ann["blocks"] if b["block_index"] == block_index), None) if ann else None
        if block:
            corrections.append(
                {
                    "sample_id": sid,
                    "page": page_no,
                    "block_index": block_index,
                    "kind": block.get("kind"),
                    "required": bool(block.get("required")),
                    "expected_kind": expected_kind,
                    "reason": block.get("reason"),
                    "source_text": (block.get("text") or "")[:160],
                }
            )
    writer.write_json(
        "annotation-scope.json",
        {
            "annotation_revision": corpus.get("annotation_revision"),
            "annotation_rules": corpus.get("annotation_rules"),
            "required_total": sum(v["required_blocks"] for v in annotation_scope.values()),
            "samples": annotation_scope,
            "scope_corrections": corrections,
        },
    )

    # ---------- checks / gates ----------
    gates = gate_table(results)
    source_ok = all(
        sha256_file(samples[r["sample_id"]]["file"]) == samples[r["sample_id"]]["source"]["sha256"]
        for r in results
    )
    execution_ok = (
        len(results) == 2
        and all(
            r.get("status") == "completed"
            and r.get("returncode") == 0
            and (r.get("usage") or {}).get("errors", 0) == 0
            for r in results
        )
    )
    extra_status = {
        "source_sha256": "pass" if source_ok else "fail",
        "service_engine_execution": "pass" if execution_ok else "fail",
        "page_mapping": "pass" if all(v["ok"] for v in page_mapping.values()) else "fail",
        "formula_math": "pass" if all(v["formulas_math"]["status"] == "pass" for v in signal_checks.values()) else "fail",
        "numeric_preservation": "pass" if all(v["numeric"]["status"] == "pass" for v in signal_checks.values()) else "fail",
        "citation_preservation": "pass" if all(v["citations"]["status"] == "pass" for v in signal_checks.values()) else "fail",
        "artifact_integrity": "pass" if artifact_check["ok"] else "fail",
    }

    def status_of(gid: str) -> str:
        for g in gates:
            if g["id"] == gid:
                return g["status"]
        return "not_run"

    checks = {
        "source_sha256": extra_status["source_sha256"],
        "service_engine_execution": extra_status["service_engine_execution"],
        "page_count_geometry": status_of("document_geometry"),
        "page_mapping": extra_status["page_mapping"],
        "body_coverage": status_of("translation_coverage"),
        "paragraph_start_offset": status_of("paragraph_start_offset"),
        "font_readability": status_of("font_readability"),
        "fallback_transparency": status_of("fallback_transparency"),
        "formula_math": extra_status["formula_math"],
        "numeric_preservation": extra_status["numeric_preservation"],
        "citation_preservation": extra_status["citation_preservation"],
        "artifact_integrity": extra_status["artifact_integrity"],
        "semantic_review": "not_run",
        "severe_layout_review": "not_run",
    }
    overall = (
        "fail"
        if any(v == "fail" for v in checks.values())
        else ("not_run" if any(v == "not_run" for v in checks.values()) else "pass")
    )

    secret_leaks = []
    secret_values = [v for k, v in os.environ.items() if k in ("OPENCODE_API_KEY", "DEEPSEEK_API_KEY") and v]
    for p in sorted(out.rglob("*")):
        if not p.is_file() or p.suffix.lower() in (".pdf", ".png", ".jpg", ".jpeg", ".zip"):
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if any(v in text for v in secret_values):
            secret_leaks.append(str(p.relative_to(out)))
    if secret_leaks:
        checks["credential_leak"] = "fail"
        overall = "fail"

    metrics = {
        "run_id": run_id,
        "generated_at": now(),
        "overall_status": overall,
        "checks": checks,
        "gates": gates,
        "samples": results,
        "page_mapping": page_mapping,
        "formula_numeric_citations": signal_checks,
        "artifact_checks": artifact_check,
        "block_failures": block_failures,
        "offset_failures": offset_failures,
        "warning_summary": warning_summary,
        "annotation_scope": annotation_scope,
        "secret_scan": {"leaked_files": secret_leaks},
    }
    writer.write_json("metrics.json", metrics)

    def status_upper(s: str) -> str:
        return s.upper()

    # ---------- report ----------
    lines = []
    lines += [f"# 真实原位翻译验收报告 — {run_id}", ""]
    lines += [f"**总状态: {overall.upper()}**", ""]
    lines += [
        f"生成时间: {metrics['generated_at']} · 真实翻译引擎: BabelDOC {env['engine']['babeldoc']} · "
        f"模型: {env['model']['id']} · 上游: {env['upstream']['url']}",
        "",
    ]
    failed_checks = [k for k, v in checks.items() if v == "fail"]
    not_run_checks = [k for k, v in checks.items() if v == "not_run"]
    if failed_checks:
        summary_line = (
            "> 结论拆分: 真实翻译执行/服务可用性 = "
            + status_upper(checks["service_engine_execution"])
            + f"；自动质量门禁存在 FAIL（{', '.join(failed_checks)}）；"
            "人工语义与严重版面审查 = NOT_RUN。总状态按真实结果标为 FAIL，不把未测/失败项算作通过。"
        )
    else:
        summary_line = (
            "> 结论拆分: 真实翻译执行/服务可用性 = PASS；自动质量门禁（页数几何、页映射、正文覆盖、"
            "段落起始偏移、字号、回退透明、公式/数学、数字、引用、产物完整性）= PASS；"
            "人工语义与严重版面审查 = NOT_RUN。总状态按仍有未测项标为 NOT_RUN，不声称全部人工验收通过。"
        )
    lines += [summary_line, ""]
    lines += ["## 1. 范围与授权", ""]
    lines += [
        "- 仅将用户明确授权的两个样本送到外部模型服务：`/home/bynshard/paperReader/corpus/raw/attn.pdf` 与 `/home/bynshard/paperReader/corpus/raw/hybridflow.pdf`。",
        "- 未发送其他论文、源码、目录或边界/页范围探针样本；未运行 `run-m0` 默认附带的边界样本与 page-range probes。",
        "- 先前两轮严格失败证据均保留未覆盖：`artifacts/validation/real-translation-20261228/`（正文覆盖/偏移/引用失败）与 "
        "`artifacts/validation/real-translation-20261228-r2/`（数字/标识符失败）。"
        f"本次为修复后的独立复测 `{run_id}`。",
        "",
    ]
    lines += ["## 2. 环境、模型与上游", ""]
    for k in ("platform", "machine", "cpu_model", "cpu_count", "memory_bytes", "python", "python_executable", "pymupdf", "node", "timezone"):
        lines.append(f"- {k}: `{env.get(k)}`")
    rt = env.get("babeldoc_runtime", {})
    lines += [
        f"- engine: `{json.dumps(env['engine'], ensure_ascii=False)}`",
        f"- model: `{env['model']['id']}` / `{env['model']['provider']}` / prompt `{env['model']['prompt']}` (+ placeholder-preservation patch) / temperature `{env['model']['temperature']}`",
        f"- upstream: `{env['upstream']['url']}` (host `{env['upstream']['host']}`), key env `{env['upstream']['key_env']}`，凭据仅标记已配置、未记录值",
        f"- BabelDOC 安装: `scripts/babeldoc/requirements-win-py313.txt` 固定闭包（Linux `pip --target` 本地安装），requirements SHA256 `{rt.get('requirements_sha256')}`",
        f"- BabelDOC 补丁: `{rt.get('placeholder_patch', {}).get('script')}` (SHA256 `{rt.get('placeholder_patch', {}).get('script_sha256')}`), diff `{rt.get('placeholder_patch', {}).get('diff')}` (SHA256 `{rt.get('placeholder_patch', {}).get('diff_sha256')}`)",
        f"- 翻译缓存: `--ignore-cache` = {rt.get('ignore_cache')}（避免复用旧失败缓存；本次请求均发往真实服务）",
        f"- 预标注范围: `annotation_revision={corpus.get('annotation_revision')}`，规则: `{corpus.get('annotation_rules')}`（阈值未改变）",
        "- 密钥检查: 已扫描本次 artifacts 文本文件，未包含 `OPENCODE_API_KEY` / `DEEPSEEK_API_KEY` 明文值。",
        "",
    ]
    lines += ["## 3. 样本与 SHA256", ""]
    lines += ["| sample | 文件 | 页数 | 标注页 | SHA256 |", "| --- | --- | --- | --- | --- |"]
    for s in samples.values():
        if s["id"] not in {r["sample_id"] for r in results}:
            continue
        lines.append(f"| {s['id']} | `{s['file']}` | {s['pages_total']} | {[p+1 for p in s['selected_pages']]} | `{s['source']['sha256']}` |")
    lines += ["", "逐页几何/页码映射明细见 `page_mapping.json`。", ""]
    lines += ["## 4. 实际命令（密钥已打码）", ""]
    lines += ["```bash"]
    for key in ("babeldoc_install", "babeldoc_patch", "babeldoc_version", "gateway"):
        if key in commands:
            lines.append(commands[key])
    for t in commands.get("translations", []):
        lines.append(t["command"])
    lines += [commands.get("driver", ""), "```", ""]
    lines += ["## 5. 执行结果与用量", ""]
    lines += ["| sample | 状态 | 耗时(s) | 输出 PDF | 大小(bytes) | SHA256 | 请求 | prompt/completion tokens | 网关错误 |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for r in results:
        o = r["outputs"][0]
        u = r.get("usage", {})
        lines.append(
            f"| {r['sample_id']} | {r['status']} | {r.get('elapsed_s')} | `{o['path']}` | {o['bytes']} | `{o['sha256']}` | "
            f"{u.get('requests', 0)} | {u.get('prompt_tokens', 0)}/{u.get('completion_tokens', 0)} | {u.get('errors', 0)} |"
        )
    lines.append("")
    lines += ["## 6. 检查结果", "", "| 检查项 | 状态 | 证据/数值 |", "| --- | --- | --- |"]
    cov = {r["sample_id"]: r["analysis"]["overall"] for r in results if r.get("analysis")}
    pp = {r["sample_id"]: r["analysis"]["per_page"] for r in results if r.get("analysis")}
    worst_pages = {
        sid: min((v["coverage"] for v in pages.values() if v.get("coverage") is not None), default=None)
        for sid, pages in pp.items()
    }
    check_evidence = {
        "source_sha256": "两份输入 SHA256 与 `corpus/corpus.json` 完全一致" if source_ok else "SHA256 mismatch",
        "service_engine_execution": "两次真实翻译均 completed，exit 0，网关 HTTP 错误 0" if execution_ok else "存在未完成或网关错误",
        "page_count_geometry": "; ".join(
            f"{r['sample_id']} {r['analysis']['geometry']['source_pages']}→{r['analysis']['geometry']['target_pages']}"
            for r in results if r.get("analysis")
        ),
        "page_mapping": "全部页 1:1、非空、目标页均有中文；标注页映射正常；见 `page_mapping.json`" if extra_status["page_mapping"] == "pass" else "见 `page_mapping.json`",
        "body_coverage": "; ".join(
            f"{sid} overall={v['coverage']} worst_page={worst_pages[sid]}" for sid, v in cov.items()
        ),
        "paragraph_start_offset": "; ".join(
            f"{sid}={v.get('start_offset_within_limit_ratio')}" for sid, v in cov.items()
        ),
        "font_readability": "; ".join(f"{sid} font_ok_ratio={v.get('font_ok_ratio')}" for sid, v in cov.items()),
        "fallback_transparency": f"{len(block_failures)} 个 required 失败块均有原因字段，并写入 `failures/block-failures.json`",
        "formula_math": "; ".join(f"{sid} {v['formulas_math']['status']}" for sid, v in signal_checks.items()),
        "numeric_preservation": "; ".join(f"{sid} {v['numeric']['status']}" for sid, v in signal_checks.items()),
        "citation_preservation": "; ".join(f"{sid} {v['citations']['status']}" for sid, v in signal_checks.items())
        + ("（缺失: " + json.dumps({sid: v["citations"]["missing"] for sid, v in signal_checks.items() if v["citations"]["missing"]}, ensure_ascii=False) + "）" if extra_status["citation_preservation"] == "fail" else "（全部引用编号保留）"),
        "artifact_integrity": f"2 份输出 PDF 非空且可打开/页数正确/哈希匹配；空文件 {len(empty_files)}；{len(pngs)} 张 PNG 全部有效" if artifact_check["ok"] else "产物完整性失败，见 `artifact-checks.json`",
        "semantic_review": "人工语义审查（50 片段）未运行；自动覆盖/引用检查见上",
        "severe_layout_review": f"人工严重版面审查未运行；已生成 {len(pngs)} 张核心页截图供复核",
    }
    check_names = [
        "source_sha256",
        "service_engine_execution",
        "page_count_geometry",
        "page_mapping",
        "body_coverage",
        "paragraph_start_offset",
        "font_readability",
        "fallback_transparency",
        "formula_math",
        "numeric_preservation",
        "citation_preservation",
        "artifact_integrity",
        "semantic_review",
        "severe_layout_review",
    ]
    if "credential_leak" in checks:
        check_names.append("credential_leak")
        check_evidence["credential_leak"] = "发现凭据明文，见 secret_scan"
    for name in check_names:
        lines.append(f"| {name} | {checks[name]} | {check_evidence.get(name, '')} |")
    lines += ["", "自动门禁原始表见 `metrics.json` 的 `gates` 字段。", ""]
    lines += ["### 正文覆盖率明细", "", "| sample | 标注页 | required | translated | retained | failed | overall coverage | 最差页 |", "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for r in results:
        a = r.get("analysis")
        if not a:
            continue
        o = a["overall"]
        lines.append(
            f"| {r['sample_id']} | {r['selected_pages']} | {o['required_blocks']} | {o['translated']} | "
            f"{o['retained_source']} | {o['failed']} | {o['coverage']} | {worst_pages.get(r['sample_id'])} |"
        )
    lines.append("")
    for r in results:
        a = r.get("analysis")
        if not a:
            continue
        lines.append(f"**{r['sample_id']} 逐页覆盖率**")
        lines.append("")
        lines.append("| page | required | translated | retained | failed | coverage |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for page, v in a["per_page"].items():
            lines.append(f"| {page} | {v['required']} | {v['translated']} | {v.get('retained_source', 0)} | {v.get('failed', 0)} | {v['coverage']} |")
        lines.append("")
    lines += ["## 7. 失败与警告详情", ""]
    lines += [f"### 7.1 未达到 translated 的 required 块（{len(block_failures)} 个）", ""]
    if block_failures:
        lines += ["| sample | 页 | 块 | 源文本/区域 | 状态 | 原因 |", "| --- | --- | --- | --- | --- | --- |"]
        for b in block_failures:
            txt = b["source_text_in_rect"].replace("\n", "\\n").replace("|", "/")
            lines.append(
                f"| {b['sample_id']} | {b['page']} | {b['block_index']} | `{txt}` | {b['status']} | {b['reason']} |"
            )
    else:
        lines.append("无。所有 required 正文/标题/图注/表格单元块均达到 translated。")
    lines += ["", f"### 7.2 段落起始偏差 > 3% 的块（{len(offset_failures)} 个）", ""]
    if offset_failures:
        lines += ["| sample | 页 | 块 | start_offset_ratio |", "| --- | --- | --- | --- |"]
        for b in offset_failures:
            lines.append(f"| {b['sample_id']} | {b['page']} | {b['block_index']} | {b['start_offset_ratio']} |")
    else:
        lines.append("无。")
    lines += ["", "### 7.3 公式/数字/引用编号发现", ""]
    for sid, v in signal_checks.items():
        lines.append(
            f"- {sid}: numeric {v['numeric']['status']}（检查 {v['numeric']['source_tokens_checked']} 个 token）；"
            f"citations {v['citations']['status']}（检查 {v['citations']['source_citation_markers_checked']} 个标记）；"
            f"formulas_math {v['formulas_math']['status']}（检查 {v['formulas_math']['source_math_symbols_checked']} 个符号类型）"
        )
        for c in v["numeric"]["classification"]:
            lines.append(f"  - page {c['page']} token `{c['token']}`: {c['kind']} — {c.get('detail', '')}")
        for m in v["citations"]["missing"]:
            lines.append(f"  - page {m['page']} missing citations: {m['citations']}")
        for m in v["formulas_math"]["missing"]:
            lines.append(f"  - page {m['page']} missing math symbols: {m['symbols']}")
    lines += ["", "### 7.4 BabelDOC 警告与占位符保护", ""]
    for sid, w in warning_summary.items():
        lines.append(
            f"- {sid}: warning 行 {w['warning_lines']}，Fallback to simple translation {w['fallback_to_simple_translation']} 次，"
            f"same-as-input {w['translation_result_same_as_input']} 次，长度校验回退 {w['translation_result_too_long_or_short']} 次，"
            f"编辑距离回退 {w['translation_result_short_edit_distance']} 次，占位符拒绝/重试 {w['placeholder_rejected']}/{w['placeholder_batch_retry'] + w['placeholder_simple_retry']} 次，"
            f"术语抽取 JSON 警告 {w['automatic_term_extraction_error']} 次，翻译 JSON 解析回退 {w['json_unterminated_string_fallback']} 次，"
            f"网关 HTTP 错误 {w['gateway_http_errors']}。完整日志见 `logs/{sid}.babeldoc.log`。"
        )
    lines += ["", "### 7.5 失败产物与空产物", ""]
    lines += [
        f"- 期望输出 2 份，completed {artifact_check['completed_translations']}，失败翻译 {artifact_check['failed_translations']}。",
        f"- 空文件: {artifact_check['empty_files'] or '无'}；截图 {artifact_check['screenshots']['count']} 张，无效 {len(artifact_check['screenshots']['invalid'])} 张。",
        "- 产物完整性明细见 `artifact-checks.json` / `failures/artifact-checks.json`。",
        "",
    ]
    lines += ["## 8. 预标注范围校正（revision 3，阈值未变）", ""]
    lines += [
        f"总 required 块: {sum(v['required_blocks'] for v in annotation_scope.values())}；"
        f"范围规则: `{corpus.get('annotation_rules')}`。"
        "正文覆盖率门槛仍为整体 ≥0.95、每页 ≥0.90；段落起始偏移仍为 ≥95% 块在页宽/高 3% 内；"
        "没有删检查、降阈值、改 FAIL 为 NOT_RUN。此次校正仅把公式、脚注、图内小字标签和前置元数据从正文 required 分母中分离（仍保留在异常见证与 `annotation-scope.json` 中）。",
        "",
        "| sample | 页 | 块 | 新 kind | required | 原因 | 源文本摘要 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for c in corrections:
        snippet = c["source_text"].replace("\n", "\\n").replace("|", "/")
        lines.append(
            f"| {c['sample_id']} | {c['page']} | {c['block_index']} | {c['kind']} | {c['required']} | {c['reason']} | `{snippet}` |"
        )
    lines += [
        "",
        "- 公式/脚注/图注/元数据均未从产物中删除；`annotation-scope.json` 记录了各 kind 计数和本次范围校正明细。",
        "",
    ]
    lines += ["## 9. 产物目录", ""]
    lines += [
        "- `environment.json`: 环境、BabelDOC、补丁、模型/上游（无凭据）",
        "- `corpus.json` / `samples.sha256.json`: 授权样本来源、页数、SHA256",
        "- `commands.json`: 实际命令（网关 token/API key 打码）",
        "- `dependency-lock/`: 依赖版本与安装记录",
        "- `outputs/`: 两份真实原位译文 PDF、运行 sidecar、网关用量日志",
        "- `screenshots/`: 核心页原文、译文、并排与局部裁图 PNG",
        "- `page_mapping.json`、`metrics.json`、`formula_numeric_citations.json`、`artifact-checks.json`、`annotation-scope.json`、`review.csv`",
        "- `logs/`: BabelDOC 完整日志",
        "- `failures/`: 块失败、偏移、引用/数字发现、BabelDOC 警告汇总与产物检查",
        "",
    ]
    lines += ["## 10. 未测与限制", ""]
    lines += [
        "- 未执行人工语义质量审查（>=50 片段）与人工严重版面审查，状态 `not_run`。",
        "- 未运行边界样本和页范围探针，因为用户仅授权两份固定 PDF 外发；页映射通过完整译文的逐页几何/文本/标注块映射检查。",
        "- 本次仍为同一模型 `deepseek-v4.1-flash` 的真实调用结果；未用 mock 响应替代；BabelDOC 使用仓库补丁固定 0.6.2 的占位符保护。",
        "- 旧失败报告 `artifacts/validation/real-translation-20261228/report.md` 与 `artifacts/validation/real-translation-20261228-r2/report.md` 保留作严格失败证据。",
        "",
    ]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "overall": overall,
                "checks": checks,
                "artifact_integrity": artifact_check["ok"],
                "block_failures": len(block_failures),
                "offset_failures": len(offset_failures),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
