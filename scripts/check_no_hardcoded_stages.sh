#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
echo "== check_no_hardcoded_stages =="
# After workflow engine is fully live these should be empty outside migrations/tests/legacy compatibility.
# For M1-M3 we only fail on NEW hardcoding patterns that reintroduce STAGE_ORDER arrays in non-legacy files.
# Baseline known files are allowed until M7/M8 complete.
ALLOW='migrations|tests|phase_utils|workflow\.py|models\.py|stages\.ts|workflow\.ts|document_phases'
if grep -RIn --include='*.py' --include='*.ts' --include='*.tsx' -E 'STAGE_ORDER\s*=\s*\[' "$ROOT" 2>/dev/null \
  | grep -vE "$ALLOW" | grep -v node_modules | grep -v __pycache__; then
  echo "FAIL: STAGE_ORDER array outside allowed legacy files"
  FAIL=1
fi
if [ "$FAIL" -ne 0 ]; then exit 1; fi
echo "OK (legacy STAGE_ORDER still present in allowed files until M7/M8)"
exit 0
