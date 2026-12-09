#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/project/backend"
FRONTEND_DIR="$ROOT_DIR/project/frontend"
STATE_DIR="${WRANGLER_STATE_DIR:-$BACKEND_DIR/.wrangler/state}"
BACKEND_PORT="${BACKEND_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-8788}"
SEED_FLAG=false

for arg in "$@"; do
    case "$arg" in
        --seed) SEED_FLAG=true ;;
        *)
            echo "Unknown option: $arg (supported: --seed)" >&2
            exit 1
            ;;
    esac
done

if [[ ! -d "$BACKEND_DIR/node_modules" || ! -d "$FRONTEND_DIR/node_modules" ]]; then
    echo "Missing dependencies. Install first:" >&2
    echo "  (cd project/backend && npm install) && (cd project/frontend && npm install)" >&2
    exit 1
fi

mkdir -p "$STATE_DIR"

if [[ "$SEED_FLAG" == "true" ]]; then
    WRANGLER_STATE_DIR="$STATE_DIR" "$BACKEND_DIR/scripts/seed-local.sh"
else
    WRANGLER_STATE_DIR="$STATE_DIR" "$BACKEND_DIR/scripts/migrate-local.sh"
fi

echo "Building frontend SPA..."
(cd "$FRONTEND_DIR" && npm run build)

BE_ARGS=(
    --local
    --port "$BACKEND_PORT"
    --inspector-port "${BACKEND_INSPECTOR_PORT:-0}"
    --show-interactive-dev-session=false
    --persist-to "$STATE_DIR"
    --config "$BACKEND_DIR/wrangler.jsonc"
)
if [[ ! -f "$BACKEND_DIR/.dev.vars" ]]; then
    BE_ARGS+=(--var "FRONTEND_URL:${FRONTEND_URL:-http://localhost:${FRONTEND_PORT}}")
fi

FE_ARGS=(
    --local
    --port "$FRONTEND_PORT"
    --inspector-port "${FRONTEND_INSPECTOR_PORT:-0}"
    --show-interactive-dev-session=false
    --config "$FRONTEND_DIR/wrangler.jsonc"
)
if [[ ! -f "$FRONTEND_DIR/.dev.vars" ]]; then
    FE_ARGS+=(--var "API_BASE_URL:${API_BASE_URL:-http://localhost:${BACKEND_PORT}}")
fi

BE_PID=""
FE_PID=""

cleanup() {
    trap - INT TERM EXIT
    echo ""
    echo "Stopping local Wrangler Workers..."
    for pid in "$BE_PID" "$FE_PID"; do
        if [[ -n "$pid" ]]; then
            pkill -TERM -P "$pid" 2>/dev/null || true
            kill -TERM "$pid" 2>/dev/null || true
        fi
    done
    wait "$BE_PID" "$FE_PID" 2>/dev/null || true
}
on_signal() {
    cleanup
    exit 0
}
trap on_signal INT TERM
trap cleanup EXIT

echo "Starting lexide-backend Worker on http://localhost:${BACKEND_PORT} ..."
(cd "$BACKEND_DIR" && exec ./node_modules/.bin/wrangler dev "${BE_ARGS[@]}") &
BE_PID=$!

echo "Starting lexide-frontend Worker on http://localhost:${FRONTEND_PORT} ..."
(cd "$FRONTEND_DIR" && exec ./node_modules/.bin/wrangler dev "${FE_ARGS[@]}") &
FE_PID=$!

READY=false
for _ in $(seq 1 45); do
    if ! kill -0 "$BE_PID" 2>/dev/null || ! kill -0 "$FE_PID" 2>/dev/null; then
        echo "A local Wrangler Worker exited unexpectedly." >&2
        exit 1
    fi
    if curl -sf "http://127.0.0.1:${BACKEND_PORT}/ready" >/dev/null 2>&1 \
        && curl -sf "http://127.0.0.1:${FRONTEND_PORT}/config.json" >/dev/null 2>&1; then
        READY=true
        echo ""
        echo "LexIDE local Wrangler stack is ready:"
        echo "  Frontend : http://localhost:${FRONTEND_PORT}"
        echo "  Backend  : http://localhost:${BACKEND_PORT}"
        echo "  Ready    : http://localhost:${BACKEND_PORT}/ready"
        echo "  Config   : http://localhost:${FRONTEND_PORT}/config.json"
        echo "Press Ctrl+C to stop both Workers."
        break
    fi
    sleep 1
done

if [[ "$READY" != "true" ]]; then
    echo "Timed out waiting for local Wrangler Workers on ports ${BACKEND_PORT} and ${FRONTEND_PORT}." >&2
    exit 1
fi

while kill -0 "$BE_PID" 2>/dev/null && kill -0 "$FE_PID" 2>/dev/null; do
    sleep 1
done
echo "A local Wrangler Worker stopped unexpectedly." >&2
exit 1
