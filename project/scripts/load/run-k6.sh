#!/usr/bin/env bash
# Load test bằng k6 trên wrangler dev + D1 local (dữ liệu tạm, xoá khi xong).
#   run-k6.sh [smoke|load|stress|spike|soak]   (mặc định: load, 50 user)
#   run-k6.sh load 200                         (load với 200 user)
set -euo pipefail
TYPE="${1:-load}"; VUS="${2:-50}"; NAME="$TYPE${2:+-$2}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; BE="$ROOT/backend"; OUT="$ROOT/docs/evidence/week15/k6"
TMP="$(mktemp -d)"; CONFIG="$BE/.wrangler-k6.jsonc"; W=""
trap '[[ -n "$W" ]] && kill "$W" 2>/dev/null; rm -rf "$TMP" "$CONFIG"' EXIT
mkdir -p "$OUT"

# Mọi user ảo chung một IP nên phải tắt rate limiter, nếu không sẽ đo limiter chứ không đo API
perl -0pe 's/\s*"ratelimits":\s*\[.*?\n    \],//s; s/.*"\$schema".*\n//' "$BE/wrangler.jsonc" > "$CONFIG"
WRANGLER_STATE_DIR="$TMP/state" "$BE/scripts/migrate-local.sh" >/dev/null 2>&1
(cd "$BE" && exec ./node_modules/.bin/wrangler dev -c "$CONFIG" --ip 127.0.0.1 --port 8090 --inspector-port 0 \
    --persist-to "$TMP/state" --log-level error) >"$TMP/server.log" 2>&1 &
W=$!
for _ in $(seq 60); do curl -sf http://127.0.0.1:8090/ready >/dev/null && break; sleep 0.5; done

k6 run --quiet --no-color -e TYPE="$TYPE" -e VUS="$VUS" "$ROOT/scripts/load/k6.js" | tee "$OUT/$NAME.txt"
