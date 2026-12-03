#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${WRANGLER_STATE_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$STATE_DIR"

echo "Applying local D1 migrations (state: $STATE_DIR)..."

CI=true npx --prefix "$ROOT_DIR" wrangler d1 migrations apply lexide-backend-db \
    --local \
    --persist-to "$STATE_DIR" \
    --config "$ROOT_DIR/wrangler.jsonc"

echo "Local D1 migrations applied successfully."
