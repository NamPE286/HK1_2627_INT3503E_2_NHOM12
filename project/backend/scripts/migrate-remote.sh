#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Applying remote D1 migrations (dedicated lexide-soa-* databases)..."

CI=true npx wrangler d1 migrations apply lexide-soa-identity-db \
    --remote \
    --config "$ROOT_DIR/services/identity-service/wrangler.jsonc"

CI=true npx wrangler d1 migrations apply lexide-soa-library-db \
    --remote \
    --config "$ROOT_DIR/services/library-service/wrangler.jsonc"

echo "Remote D1 migrations applied successfully."
