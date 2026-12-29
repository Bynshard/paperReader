#!/usr/bin/env python3
"""Create an evidence-only execution report for the 200-case UX plan."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "tests/real-user-interaction-200.md"
OUT = ROOT / "artifacts/validation/tc-200-local-20261229"

# These are the cases exercised by the current real Electron workflow. The
# mapping is deliberately explicit so a passing local check never masquerades
# as an observed GUI journey.
ELECTRON_CASES = {
    1, 3, 5, 6, 7, 8, 9, 10, 13, 14, 16, 17, 21, 36, 37, 41, 42, 43, 44,
    49, 50, 51, 52, 53, 55, 70, 75, 76, 77, 78, 79, 80, 81, 82, 89, 90, 91,
    96, 98, 99, 100, 102, 105, 108, 110, 112, 114, 117, 118, 119, 120, 126,
    130, 132, 133, 134, 135, 138, 140, 167, 170, 171, 198,
}

# These cases have direct local evidence from the fresh acceptance matrix.
LOCAL_CASES = {
    16, 17, 18, 19, 20, 21, 22, 25, 26, 28, 29, 30, 31, 32, 33, 34, 35,
    37, 38, 39, 40, 41, 42, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54,
    55, 56, 57, 60, 61, 62, 63, 64, 66, 67, 68, 69, 70, 71, 72, 73, 74,
    76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 93, 94, 95, 97,
    98, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112,
    113, 114, 115, 116, 117, 118, 120, 121, 123, 124, 125, 126, 127, 128,
    129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142,
    143, 144, 145, 146, 148, 149, 150, 154, 158, 162, 163, 167, 168, 169,
    170, 171, 172, 173, 175, 176, 178, 179, 181, 182, 183, 184, 185, 186,
    187, 188, 189, 190, 191, 194, 197, 198, 200,
}

# Environment-gated cases cannot be observed in this Linux, no-credentials
# run. They remain blocked instead of being called passed.
BLOCKED_CASES = {
    4, 26, 27, 30, 31, 33, 147, 151, 152, 153, 155, 156, 157, 159, 160,
    161, 164, 165, 166, 174, 177, 180, 182, 183, 184, 185, 186, 187, 188,
    192, 193, 194, 195, 196,
}


def cases() -> list[dict[str, object]]:
    text = PLAN.read_text(encoding="utf-8")
    rows: list[dict[str, object]] = []
    for block in re.split(r"(?=^### TC-)", text, flags=re.M):
        match = re.search(r"^### TC-(\d+): (.*)$", block, flags=re.M)
        if not match:
            continue
        number = int(match.group(1))
        title = match.group(2).strip()
        priority = re.search(r"^- Priority: (P\d)", block, flags=re.M)
        if number in BLOCKED_CASES:
            status = "blocked"
            evidence = "environment limitation"
            result = "Blocked by unavailable real credentials, host, or external service."
        elif number in ELECTRON_CASES:
            status = "passed"
            evidence = "observed run"
            result = "Covered by real-workflow-100 Electron run."
        elif number in LOCAL_CASES:
            status = "passed"
            evidence = "observed run"
            result = "Covered by tc-200-local-20261229 local acceptance evidence."
        else:
            status = "not executed"
            evidence = "code-derived"
            result = "No direct user-flow artifact was assigned to this case."
        rows.append({
            "id": f"TC-{number:03d}",
            "title": title,
            "priority": priority.group(1) if priority else None,
            "status": status,
            "evidence_basis": evidence,
            "result": result,
        })
    return rows


def main() -> None:
    rows = cases()
    counts = {key: sum(row["status"] == key for row in rows) for key in ("passed", "failed", "blocked", "not executed")}
    payload = {
        "run_id": "tc-200-local-20261229",
        "total": len(rows),
        "counts": counts,
        "acceptance_verdict": "UNVERIFIED (Plan Only)",
        "health_score": None,
        "reason": "P0 cases remain blocked or not executed. A local matrix PASS and Electron workflow PASS do not prove every TC-* journey.",
        "evidence": {
            "local_matrix": "artifacts/validation/tc-200-local-20261229/checks.json",
            "electron_workflow": "artifacts/validation/real-workflow-100/report.json",
        },
        "cases": rows,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "tc-200-execution.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines = [
        "# TC-200 execution report",
        "",
        f"- Total: {len(rows)}",
        f"- Passed: {counts['passed']}",
        f"- Blocked: {counts['blocked']}",
        f"- Not executed: {counts['not executed']}",
        "- Verdict: **UNVERIFIED (Plan Only)**",
        "",
        "The local matrix and real Electron workflow passed. The full acceptance gate remains unverified because some P0/P1 journeys require unavailable real credentials, Windows, browser hosts, or manual visual review.",
        "",
        "| ID | Priority | Status | Title | Evidence |",
        "|---|---|---|---|---|",
    ]
    lines.extend(f"| {row['id']} | {row['priority']} | {row['status']} | {row['title']} | {row['evidence_basis']} |" for row in rows)
    (OUT / "tc-200-execution.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps({"total": len(rows), **counts, "verdict": payload["acceptance_verdict"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
