#!/usr/bin/env bash
# Week-15 test report: backend + frontend tests with coverage, OpenAPI lint. `security` = security suite only.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$ROOT/docs/evidence/week15"; mkdir -p "$OUT"
run() { printf '\n\033[1;36m== %s ==\033[0m\n' "$1"; (cd "$ROOT/$2" && eval "$3" 2>&1 | grep -av '"level":"' | tee "$OUT/$4.txt" | grep -E "$5"); }
KEEP='\(fail\)|All files|^ *[0-9]+ (pass|fail)|expect\(\) calls|^Ran '

if [[ "${1:-}" == security ]]; then
    run "Security suite" backend "bun test tests/security.test.ts --reporter=junit --reporter-outfile=$OUT/security-junit.xml" security-tests "$KEEP"
    perl -ne 's/&apos;/\x27/g; print "  ✓ $1\n" if /<testcase name="([^"]+)"/ && !/failure/' "$OUT/security-junit.xml"; exit
fi
run "Backend tests + coverage" backend "bun run test --coverage" backend-tests "$KEEP|src/(controllers|middlewares)/"
run "Open bugs (red by design)" backend "bun run test:bugs" known-bugs "$KEEP"
run "Frontend tests + coverage" frontend "bun test worker/ tests/ --coverage" frontend-tests "$KEEP|src/lib/|worker/"
run "OpenAPI lint" backend/contracts "npx --yes @redocly/cli lint --config redocly.yaml openapi.yaml" openapi-lint 'valid|error|warning'
