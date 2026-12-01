#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${WRANGLER_STATE_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$STATE_DIR"

"$ROOT_DIR/scripts/migrate-local.sh"

echo "Starting LexIDE SOA Week-13 3-Worker stack on http://localhost:8080 ..."
exec npx wrangler dev \
    --port 8080 \
    --persist-to "$STATE_DIR" \
    -c "$ROOT_DIR/services/gateway/wrangler.jsonc" \
    -c "$ROOT_DIR/services/identity-service/wrangler.jsonc" \
    -c "$ROOT_DIR/services/library-service/wrangler.jsonc"
