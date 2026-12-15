#!/usr/bin/env bash
# Week-15 load test on local Workers runtime (wrangler dev + local D1).
#   run-load.sh          full matrix: read/write/mixed/list/login (limiter off) + burst (limiter on)
#   run-load.sh compare  GET /documents before (SELECT *, a7134dc^) vs after the fix
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; BE="$ROOT/backend"; D="${DURATION:-30}"
BASE=http://127.0.0.1:8090; TMP="$(mktemp -d)"; NOLIMIT="$BE/.wrangler-nolimit.jsonc"
MODEL="$BE/src/models/document.model.ts"; cp "$MODEL" "$TMP/model.ts"
trap 'kill $W 2>/dev/null || true; cp "$TMP/model.ts" "$MODEL"; rm -rf "$TMP" "$NOLIMIT"' EXIT
mkdir -p "$ROOT/docs/evidence/week15"
# Same config minus the RATE_LIMITER binding → middleware becomes a no-op (measure Worker + D1 only)
perl -0pe 's/\s*"ratelimits":\s*\[.*?\n    \],//s; s/.*"\$schema".*\n//' "$BE/wrangler.jsonc" > "$NOLIMIT"

up() { rm -rf "$TMP/s"; WRANGLER_STATE_DIR="$TMP/s" "$BE/scripts/migrate-local.sh" >/dev/null 2>&1
    (cd "$BE" && exec ./node_modules/.bin/wrangler dev -c "$1" --ip 127.0.0.1 --port 8090 --inspector-port 0 --persist-to "$TMP/s" --log-level error) >/dev/null 2>&1 &
    W=$!; until curl -sf $BASE/ready >/dev/null; do sleep 0.5; done; }
down() { kill $W; wait $W 2>/dev/null || true; }
load() { bun "$ROOT/scripts/load/load.ts" $BASE "$@"; }

echo "Env: $(sysctl -n machdep.cpu.brand_string), $(sysctl -n hw.ncpu) cores · bun $(bun -v) · wrangler $("$BE/node_modules/.bin/wrangler" -v | tail -1) · ${D}s/run, 50 docs × 64 KB"

if [[ "${1:-}" == compare ]]; then
    git -C "$ROOT" show a7134dc^:project/backend/src/models/document.model.ts > "$MODEL"
    up "$NOLIMIT"; load list 50 "$D" list-BEFORE; down
    cp "$TMP/model.ts" "$MODEL"
    up "$NOLIMIT"; load list 50 "$D" list-AFTER; down
    exit
fi

up "$NOLIMIT"
for v in 10 50 100; do load read $v "$D" read-$v; done
for v in 10 50; do load write $v "$D" write-$v; done
load mixed 50 "$D" mixed-50; load list 50 "$D" list-50; load login 10 "$D" login-10
down
echo -e "\n== Rate limiter ON (300 req/60s/key) =="
up "$BE/wrangler.jsonc"; load burst 20 10 burst-429
curl -si $BASE/api/v1/auth/me | grep -iE '^HTTP|^retry-after'; down
