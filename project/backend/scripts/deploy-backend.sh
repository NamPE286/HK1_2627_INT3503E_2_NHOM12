#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "Deploying 6 backend Workers in Service Binding dependency order..."
npx wrangler deploy -c services/identity-service/wrangler.jsonc
npx wrangler deploy -c services/library-service/wrangler.jsonc
npx wrangler deploy -c services/ai-inference-service/wrangler.jsonc --var AI_MODE:live
npx wrangler deploy -c services/rule-engine-service/wrangler.jsonc
npx wrangler deploy -c services/analysis-orchestrator/wrangler.jsonc
npx wrangler deploy -c services/gateway/wrangler.jsonc
echo "All 6 backend Workers deployed successfully (only lexide-soa-gateway is public)."
