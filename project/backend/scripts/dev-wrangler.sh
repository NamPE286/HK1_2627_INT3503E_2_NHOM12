#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${WRANGLER_STATE_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$STATE_DIR"

"$ROOT_DIR/scripts/migrate-local.sh"

echo "Starting lexide-backend Worker on http://localhost:8080 ..."
exec npx wrangler dev \
    --port 8080 \
    --persist-to "$STATE_DIR" \
    --config "$ROOT_DIR/wrangler.jsonc"
