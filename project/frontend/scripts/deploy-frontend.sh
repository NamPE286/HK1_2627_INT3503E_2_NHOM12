#!/usr/bin/env bash
set -euo pipefail

FRONTEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$FRONTEND_DIR"

echo "Building SvelteKit SPA & deploying standalone frontend Worker (lexide-soa-frontend)..."
bun run build
npx wrangler deploy -c wrangler.jsonc
