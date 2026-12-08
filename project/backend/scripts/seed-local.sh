#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${WRANGLER_STATE_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$STATE_DIR"

WRANGLER_STATE_DIR="$STATE_DIR" "$ROOT_DIR/scripts/migrate-local.sh"

echo "Seeding local D1 database (state: $STATE_DIR)..."

CI=true npx --prefix "$ROOT_DIR" wrangler d1 execute lexide-backend-db \
    --local \
    --persist-to "$STATE_DIR" \
    --config "$ROOT_DIR/wrangler.jsonc" \
    --file "$ROOT_DIR/scripts/seed-local.sql"

echo "Local D1 seed applied successfully."
echo "Demo accounts (Workspace: Vụ Pháp chế — Demo):"
echo "  Owner : demo@lexide.vn   / Password123!"
echo "  Editor: editor@lexide.vn / Password123!"
echo "  Viewer: viewer@lexide.vn / Password123!"
