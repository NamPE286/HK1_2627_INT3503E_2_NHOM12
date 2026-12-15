#!/usr/bin/env bash
# Week 15 — run every automated test suite with coverage and print a compact report.
# Usage: ./project/scripts/test-report.sh [security]
#   (no arg)  backend + frontend unit/integration/contract/security tests with coverage
#   security  only backend/tests/security.test.ts, verbose per-case output
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/docs/evidence/week15"
mkdir -p "$OUT"
strip_logs() { grep -v '^{"ts"'; }

hr() { printf '\n\033[1;36m== %s ==\033[0m\n' "$1"; }

if [[ "${1:-}" == "security" ]]; then
    hr "Backend security suite (tests/security.test.ts)"
    (cd "$ROOT/backend" && bun test tests/security.test.ts 2>&1 | strip_logs | tee "$OUT/security-tests.txt")
    exit "${PIPESTATUS[0]}"
fi

status=0

hr "Backend: unit + integration + contract + security (bun test --coverage)"
(cd "$ROOT/backend" && bun test tests/ --coverage 2>&1 | strip_logs) | tee "$OUT/backend-tests.txt" \
    | grep -E '^tests/|\(fail\)|^-+\|-|File +\||All files|src/(controllers|middlewares|lib)/|^ *[0-9]+ (pass|fail)|expect\(\) calls|^Ran '
[[ ${PIPESTATUS[0]} -eq 0 ]] || status=1

hr "Frontend: worker + UI logic (bun test --coverage)"
(cd "$ROOT/frontend" && bun test worker/ tests/ --coverage 2>&1) | tee "$OUT/frontend-tests.txt" \
    | grep -E '\(fail\)|^-+\|-|File +\||All files|src/|worker/|^ *[0-9]+ (pass|fail)|expect\(\) calls|^Ran '
[[ ${PIPESTATUS[0]} -eq 0 ]] || status=1

hr "OpenAPI contract lint (redocly)"
(cd "$ROOT/backend/contracts" && npx --yes @redocly/cli lint --config redocly.yaml openapi.yaml 2>&1) | tee "$OUT/openapi-lint.txt" | tail -4

hr "Summary"
printf '%-34s %s\n' "Backend tests:" "$(grep -E '^ *[0-9]+ pass' "$OUT/backend-tests.txt" | xargs) / $(grep -E '^ *[0-9]+ fail' "$OUT/backend-tests.txt" | xargs)"
printf '%-34s %s\n' "Backend coverage (funcs | lines):" "$(grep 'All files' "$OUT/backend-tests.txt" | awk -F'|' '{print $2"|"$3}' | xargs)"
printf '%-34s %s\n' "Frontend tests:" "$(grep -E '^ *[0-9]+ pass' "$OUT/frontend-tests.txt" | xargs) / $(grep -E '^ *[0-9]+ fail' "$OUT/frontend-tests.txt" | xargs)"
printf '%-34s %s\n' "Frontend coverage (funcs | lines):" "$(grep 'All files' "$OUT/frontend-tests.txt" | awk -F'|' '{print $2"|"$3}' | xargs)"
printf '%-34s %s\n' "Raw logs:" "docs/evidence/week15/*.txt"
exit $status
