#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PERSIST_DIR="${PERSIST_DIR:-$ROOT_DIR/.wrangler/state}"
mkdir -p "$PERSIST_DIR"

cd "$ROOT_DIR"

echo "Applying local Cloudflare D1 migrations to $PERSIST_DIR..."
CI=true npx wrangler d1 migrations apply lexide-soa-identity-db --local --persist-to "$PERSIST_DIR" -c services/identity-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-library-db --local --persist-to "$PERSIST_DIR" -c services/library-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-ai-db --local --persist-to "$PERSIST_DIR" -c services/ai-inference-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-analysis-db --local --persist-to "$PERSIST_DIR" -c services/analysis-orchestrator/wrangler.jsonc
echo "All 4 local D1 databases migrated successfully."
