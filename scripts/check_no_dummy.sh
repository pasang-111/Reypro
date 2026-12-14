#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0

echo "== check_no_dummy =="

# Frontend demo patterns
if grep -RIn --include='*.ts' --include='*.tsx' -E 'unsplash\.com|PRODUCTS\s*=\s*\[|ProductCardDemo|catalogue-demo|seedDemo|DEMO_' "$ROOT/frontend/src" 2>/dev/null | grep -v node_modules | grep -v '.test.' | grep -v '__tests__'; then
  echo "FAIL: dummy catalogue patterns in frontend"
  FAIL=1
fi

# Backend seed commands / fixtures
if [ -f "$ROOT/backend/apps/projects/management/commands/seed_demo.py" ] || [ -f "$ROOT/backend/apps/projects/management/commands/seed_approval_stages.py" ]; then
  echo "FAIL: seed management commands still present"
  FAIL=1
fi
if grep -RIn --include='*.py' -E 'seed_demo|seed_approval|loaddata.*demo|fixtures.*demo' "$ROOT/backend/apps" 2>/dev/null | grep -v migrations | grep -v test | grep -v '#' ; then
  echo "FAIL: seed references in app code"
  FAIL=1
fi

# No default luxury package in pricing
if grep -RIn --include='*.py' -E 'or ["\x27]luxury["\x27]|default=["\x27]luxury["\x27]' "$ROOT/backend/apps/projects/pricing.py" 2>/dev/null; then
  echo "FAIL: luxury default still in pricing.py"
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
echo "OK: no dummy/seed patterns detected"
exit 0
