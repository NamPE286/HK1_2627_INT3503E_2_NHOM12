#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PERSIST_DIR="${PERSIST_DIR:-$ROOT_DIR/.wrangler/state}"
PORT="${PORT:-8080}"
AI_MODE_VAL="${AI_MODE:-mock}"

cd "$ROOT_DIR"

# Load local .dev.vars if present (never committed)
if [ -f "$ROOT_DIR/.dev.vars" ]; then
    set -a
    # shellcheck disable=SC1091
    source "$ROOT_DIR/.dev.vars"
    set +a
    AI_MODE_VAL="${AI_MODE:-$AI_MODE_VAL}"
fi

PERSIST_DIR="$PERSIST_DIR" "$ROOT_DIR/scripts/migrate-local.sh"

EXTRA_VARS=(--var "AI_MODE:${AI_MODE_VAL}")
if [ -n "${GEMINI_API_KEY:-}" ]; then
    EXTRA_VARS+=(--var "GEMINI_API_KEY:${GEMINI_API_KEY}")
fi

echo "Starting 6-service LexIDE SOA Linter on Wrangler multi-worker (gateway -> http://localhost:${PORT}, AI_MODE=${AI_MODE_VAL})..."
exec npx wrangler dev \
    -c services/gateway/wrangler.jsonc \
    -c services/identity-service/wrangler.jsonc \
    -c services/library-service/wrangler.jsonc \
    -c services/rule-engine-service/wrangler.jsonc \
    -c services/ai-inference-service/wrangler.jsonc \
    -c services/analysis-orchestrator/wrangler.jsonc \
    --port "$PORT" \
    --persist-to "$PERSIST_DIR" \
    "${EXTRA_VARS[@]}"
