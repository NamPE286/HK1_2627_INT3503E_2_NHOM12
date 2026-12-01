#!/usr/bin/env bash
set -euo pipefail

FRONTEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$FRONTEND_DIR"

echo "Deploying standalone frontend Worker (lexide-soa-frontend)..."
npx wrangler deploy -c wrangler.jsonc
