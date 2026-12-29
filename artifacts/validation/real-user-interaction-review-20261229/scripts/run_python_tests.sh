#!/usr/bin/env bash
set -u
ROOT=/home/bynshard/paperReader
LOG=$ROOT/artifacts/validation/real-user-interaction-review-20261229/logs
mkdir -p "$LOG" "$ROOT/artifacts/validation/real-user-interaction-review-20261229/python-reports"
PY=$ROOT/.venv/bin/python
export PYTHONPATH=$ROOT
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
run() {
  name="$1"; shift
  echo ">>> START $name: $*" >> "$LOG/python-tests-summary.log"
  (cd "$ROOT" && timeout 600 "$@") > "$LOG/py-$name.log" 2>&1
  rc=$?
  echo "$name exit=$rc" >> "$LOG/python-tests-summary.log"
  echo ">>> END $name exit=$rc"
}
: > "$LOG/python-tests-summary.log"
run validation_gates "$PY" scripts/test_validation_gates.py
run desktop_pdf_versions "$PY" scripts/test_desktop_pdf_versions.py
run moonlight_cli "$PY" scripts/test_moonlight_cli.py
run zotero_migration "$PY" scripts/test_zotero_migration.py --report "$ROOT/artifacts/validation/real-user-interaction-review-20261229/python-reports/zotero-migration.json"
run release_reliability "$PY" scripts/test_release_reliability.py
run responsiveness "$PY" scripts/test_responsiveness.py
run complex_pdf_fixtures "$PY" scripts/test_complex_pdf_fixtures.py
run acceptance_regressions "$PY" scripts/test_acceptance_regressions.py
run cloud_sync "$PY" scripts/test_cloud_sync.py --report "$ROOT/artifacts/validation/real-user-interaction-review-20261229/python-reports/cloud-sync.json"
run smoke_library "$PY" scripts/smoke_library.py
run audit_failure_paths "$PY" scripts/audit_failure_paths.py --enforce --report "$ROOT/artifacts/validation/real-user-interaction-review-20261229/python-reports/faults.json"
run audit_ai_context "$PY" scripts/audit_ai_context.py --enforce --report "$ROOT/artifacts/validation/real-user-interaction-review-20261229/python-reports/ai-context.json"
run offline_ocr node scripts/test_offline_ocr.cjs
echo "ALL_DONE" >> "$LOG/python-tests-summary.log"
