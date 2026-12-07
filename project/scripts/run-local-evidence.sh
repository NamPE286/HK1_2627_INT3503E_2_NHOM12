#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

RUN_DIR="$(mktemp -d /tmp/lexide-local-evidence.XXXXXX)"
BE_LOG="$RUN_DIR/backend.log"
FE_LOG="$RUN_DIR/frontend.log"
REPORT="$RUN_DIR/newman.json"
BACKEND_PORT="${BACKEND_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-8788}"
BACKEND_URL="http://127.0.0.1:$BACKEND_PORT"
FRONTEND_URL="http://127.0.0.1:$FRONTEND_PORT"

cleanup() {
    kill "${BE_PID:-}" "${FE_PID:-}" 2>/dev/null || true
    wait "${BE_PID:-}" "${FE_PID:-}" 2>/dev/null || true
    rm -rf "$RUN_DIR"
}
trap cleanup EXIT

export WRANGLER_STATE_DIR="$RUN_DIR/state"
(cd project/frontend && bun run build)
./project/backend/scripts/migrate-local.sh >/dev/null

(cd project/backend && exec ./node_modules/.bin/wrangler dev \
    --ip 127.0.0.1 --port "$BACKEND_PORT" --inspector-port 0 \
    --persist-to "$WRANGLER_STATE_DIR") >"$BE_LOG" 2>&1 &
BE_PID=$!

(cd project/frontend && exec ./node_modules/.bin/wrangler dev \
    --ip 127.0.0.1 --port "$FRONTEND_PORT" --inspector-port 0 \
    --var "API_BASE_URL:$BACKEND_URL") >"$FE_LOG" 2>&1 &
FE_PID=$!

ready=false
for _ in $(seq 1 45); do
    if curl -sf "$BACKEND_URL/ready" >/dev/null 2>&1 && curl -sf "$FRONTEND_URL/config.json" >/dev/null 2>&1; then
        ready=true
        break
    fi
    if ! kill -0 "$BE_PID" "$FE_PID" 2>/dev/null; then break; fi
    sleep 1
done
if [[ "$ready" != true ]]; then
    echo "The local Workers did not become ready on ports $BACKEND_PORT and $FRONTEND_PORT." >&2
    exit 1
fi

NEWMAN=(npx --yes newman)
if command -v newman >/dev/null; then
    NEWMAN=(newman)
fi
"${NEWMAN[@]}" run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-local.postman_environment.json \
    --env-var "base_url=$BACKEND_URL" \
    --env-var "frontend_url=$FRONTEND_URL" \
    --working-dir project/postman \
    --reporters cli,json --reporter-json-export "$REPORT" \
    --bail

node project/scripts/audit-newman-logs.mjs "$REPORT" "$BE_LOG" "$BACKEND_URL" "$FRONTEND_URL"
