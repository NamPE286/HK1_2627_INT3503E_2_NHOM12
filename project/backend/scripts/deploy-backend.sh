#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Deploying LexIDE SOA Week-13 Workers (3 backend Workers)..."

npx wrangler deploy --config "$ROOT_DIR/services/identity-service/wrangler.jsonc"
npx wrangler deploy --config "$ROOT_DIR/services/library-service/wrangler.jsonc"
npx wrangler deploy --config "$ROOT_DIR/services/gateway/wrangler.jsonc"

echo "All 3 Week-13 backend Workers deployed successfully."
