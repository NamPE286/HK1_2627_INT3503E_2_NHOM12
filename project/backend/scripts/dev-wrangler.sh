#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${WRANGLER_STATE_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$STATE_DIR"

"$ROOT_DIR/scripts/migrate-local.sh"

EXTRA_ARGS=()
if [[ ! -f "$ROOT_DIR/.dev.vars" ]]; then
    EXTRA_ARGS+=(--var "FRONTEND_URL:${FRONTEND_URL:-http://localhost:8788}")
fi

echo "Starting lexide-backend Worker on http://localhost:8080 ..."
cd "$ROOT_DIR"
exec npx wrangler dev \
    --port 8080 \
    --persist-to "$STATE_DIR" \
    --config "$ROOT_DIR/wrangler.jsonc" \
    "${EXTRA_ARGS[@]}"
