#!/usr/bin/env bash
# Week 15 performance experiment on a local Cloudflare Workers runtime (wrangler dev + local D1).
#
#   ./project/scripts/load/run-load.sh            # full matrix (≈ 6 min)
#   ./project/scripts/load/run-load.sh list       # only the GET /documents bottleneck experiment
#   ./project/scripts/load/run-load.sh burst      # only the rate-limit (429) scenario
#
# Phase A (throughput): RATE_LIMITER binding removed so we measure the Worker + D1, not the limiter.
# Phase B (protection): production wrangler.jsonc (300 req / 60 s / key) to show 429 + Retry-After.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BE="$ROOT/backend"
OUT_DIR="$ROOT/docs/evidence/week15"
OUT="$OUT_DIR/perf-results.jsonl"
PORT="${PORT:-8090}"
BASE="http://127.0.0.1:$PORT"
DURATION="${DURATION:-30}"
ONLY="${1:-all}"
mkdir -p "$OUT_DIR"

RUN_DIR="$(mktemp -d /tmp/lexide-load.XXXXXX)"
NOLIMIT_CFG="$BE/.wrangler-load.jsonc"
cleanup() {
    [[ -n "${WPID:-}" ]] && kill "$WPID" 2>/dev/null && wait "$WPID" 2>/dev/null || true
    rm -rf "$RUN_DIR" "$NOLIMIT_CFG"
}
trap cleanup EXIT

start_worker() { # $1 = config file
    WRANGLER_STATE_DIR="$RUN_DIR/state" "$BE/scripts/migrate-local.sh" >/dev/null 2>&1 || true
    (cd "$BE" && exec ./node_modules/.bin/wrangler dev --config "$1" --ip 127.0.0.1 --port "$PORT" \
        --inspector-port 0 --persist-to "$RUN_DIR/state" --log-level error) >"$RUN_DIR/wrangler.log" 2>&1 &
    WPID=$!
    for _ in $(seq 1 60); do curl -sf "$BASE/ready" >/dev/null 2>&1 && return 0; sleep 0.5; done
    echo "worker did not start"; cat "$RUN_DIR/wrangler.log"; exit 1
}
stop_worker() { kill "$WPID" 2>/dev/null; wait "$WPID" 2>/dev/null || true; unset WPID; rm -rf "$RUN_DIR/state"; }
load() { bun "$ROOT/scripts/load/load.ts" --base "$BASE" --out "$OUT" --duration "$DURATION" "$@"; }

echo "Environment: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m), $(sysctl -n hw.ncpu 2>/dev/null) cores," \
     "$(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1073741824 )) GB RAM · $(uname -sr) · bun $(bun --version) ·" \
     "wrangler $("$BE/node_modules/.bin/wrangler" --version 2>/dev/null | tail -1) (workerd + local D1/SQLite)"
echo "Workload: closed model, no think time, ${DURATION}s per run, 50 seeded docs × 64 KB legal text"

if [[ "$ONLY" != "burst" ]]; then
    # Strip the "ratelimits": [...] block → binding undefined → middleware is a no-op.
    node -e '
        const fs=require("fs"); const src=fs.readFileSync(process.argv[1],"utf8");
        const out=src.replace(/"ratelimits"\s*:\s*\[[\s\S]*?\n    \],\n/, "");
        if (out===src) { console.error("could not strip ratelimits"); process.exit(1); }
        fs.writeFileSync(process.argv[2], out.replace(/"\$schema"[^\n]*\n/, ""));
    ' "$BE/wrangler.jsonc" "$NOLIMIT_CFG"

    printf '\n\033[1;36m== Phase A: throughput (rate limiter disabled) ==\033[0m\n'
    start_worker "$NOLIMIT_CFG"
    if [[ "$ONLY" == "list" ]]; then
        load --scenario list --vus 50 --label "${LABEL:-list}"
    else
        for vus in 10 50 100; do load --scenario read  --vus "$vus" --label "read-$vus"; done
        for vus in 10 50;     do load --scenario write --vus "$vus" --label "write-$vus"; done
        load --scenario mixed --vus 50 --label "mixed-50"
        load --scenario list  --vus 50 --label "${LABEL:-list}-50"
        load --scenario login --vus 10 --label "login-10"
    fi
    stop_worker
fi

if [[ "$ONLY" == "all" || "$ONLY" == "burst" ]]; then
    printf '\n\033[1;36m== Phase B: rate limiter ON (300 req / 60 s / key) ==\033[0m\n'
    start_worker "$BE/wrangler.jsonc"
    DURATION=10 load --scenario burst --vus 20 --label "burst-ratelimit"
    printf '  429 sample: '
    curl -s -o /dev/null -w 'HTTP %{http_code}  ' "$BASE/api/v1/auth/me"
    curl -s -D - -o /dev/null "$BASE/api/v1/auth/me" | grep -i '^retry-after' || echo
    stop_worker
fi
echo -e "\nResults appended to docs/evidence/week15/perf-results.jsonl"
