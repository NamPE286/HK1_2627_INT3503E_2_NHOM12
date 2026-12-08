#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$(mktemp -d /tmp/lexide-backend-e2e.XXXXXX)"
LOG_FILE="$(mktemp /tmp/lexide-backend-wrangler.XXXXXX.log)"
PORT="${E2E_PORT:-8080}"
BASE="http://127.0.0.1:${PORT}"

cleanup() {
    local exit_code=$?
    if [[ $exit_code -ne 0 && -f "${LOG_FILE:-}" ]]; then
        echo "=== Wrangler log ($LOG_FILE) ===" >&2
        cat "$LOG_FILE" >&2 || true
    fi
    if [[ -n "${WRANGLER_PID:-}" ]]; then
        kill "$WRANGLER_PID" 2>/dev/null || true
        wait "$WRANGLER_PID" 2>/dev/null || true
    fi
    rm -rf "$STATE_DIR" "$LOG_FILE"
}
trap cleanup EXIT

export WRANGLER_STATE_DIR="$STATE_DIR"
# Runs migrate-local.sh + applies seed-local.sql (twice to prove idempotency)
"$ROOT_DIR/scripts/seed-local.sh" >/dev/null
"$ROOT_DIR/scripts/seed-local.sh" >/dev/null

WRANGLER="$ROOT_DIR/node_modules/.bin/wrangler"
if [[ ! -x "$WRANGLER" ]]; then
    WRANGLER="wrangler"
fi

"$WRANGLER" dev \
    --port "$PORT" \
    --persist-to "$STATE_DIR" \
    --config "$ROOT_DIR/wrangler.jsonc" \
    >"$LOG_FILE" 2>&1 &
WRANGLER_PID=$!

echo "Waiting for lexide-backend Worker on $BASE ..."
for _ in $(seq 1 45); do
    if curl -sf "$BASE/healthz" >/dev/null 2>&1; then
        break
    fi
    sleep 1
done

bun "$ROOT_DIR/../scripts/smoke.ts" --backend "$BASE" --check-seed
