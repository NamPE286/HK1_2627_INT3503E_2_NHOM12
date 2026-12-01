#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "Applying REMOTE Cloudflare D1 migrations to dedicated lexide-soa-*-db databases..."
CI=true npx wrangler d1 migrations apply lexide-soa-identity-db --remote -c services/identity-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-library-db --remote -c services/library-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-ai-db --remote -c services/ai-inference-service/wrangler.jsonc
CI=true npx wrangler d1 migrations apply lexide-soa-analysis-db --remote -c services/analysis-orchestrator/wrangler.jsonc
echo "All 4 remote D1 databases migrated successfully."
