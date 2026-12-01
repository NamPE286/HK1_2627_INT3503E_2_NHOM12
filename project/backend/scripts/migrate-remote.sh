#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG_FILE="$ROOT_DIR/wrangler.jsonc"

if grep -q "00000000-0000-0000-0000-000000000000" "$CONFIG_FILE"; then
    echo "Error: database_id in $CONFIG_FILE is still the placeholder UUID." >&2
    echo "Run once:" >&2
    echo "  npx wrangler d1 create lexide-backend-db" >&2
    echo "Then replace 00000000-0000-0000-0000-000000000000 in $CONFIG_FILE with the returned database_id." >&2
    exit 1
fi

echo "Applying remote D1 migrations for lexide-soa-identity-db..."

CI=true npx wrangler d1 migrations apply lexide-soa-identity-db \
    --remote \
    --config "$CONFIG_FILE"

echo "Remote D1 migrations applied successfully."
