#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

STATE_DIR="$(mktemp -d /tmp/lexide-local-evidence.XXXXXX)"
BE_LOG="$(mktemp /tmp/lexide-be-evidence.XXXXXX.log)"
FE_LOG="$(mktemp /tmp/lexide-fe-evidence.XXXXXX.log)"

cleanup() {
    kill "${BE_PID:-}" "${FE_PID:-}" 2>/dev/null || true
    wait "${BE_PID:-}" "${FE_PID:-}" 2>/dev/null || true
    rm -rf "$STATE_DIR" "$BE_LOG" "$FE_LOG"
}
trap cleanup EXIT

export WRANGLER_STATE_DIR="$STATE_DIR"
./project/backend/scripts/migrate-local.sh >/dev/null

npx --prefix project/backend wrangler dev \
    --port 8080 \
    --persist-to "$STATE_DIR" \
    --config project/backend/wrangler.jsonc >"$BE_LOG" 2>&1 &
BE_PID=$!

npx --prefix project/frontend wrangler dev \
    --port 8788 \
    --var API_BASE_URL:http://localhost:8080 \
    --config project/frontend/wrangler.jsonc >"$FE_LOG" 2>&1 &
FE_PID=$!

for _ in $(seq 1 45); do
    if curl -sf http://127.0.0.1:8080/ready >/dev/null 2>&1 && curl -sf http://127.0.0.1:8788/config.json >/dev/null 2>&1; then
        break
    fi
    sleep 1
done

npx --yes newman run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-local.postman_environment.json \
    --working-dir project/postman \
    --color on \
    --bail
