#!/usr/bin/env bash
# Fail fast if AI_API_KEY is missing or rejected by the provider (URL/model read from backend/wrangler.jsonc).
set -euo pipefail
CFG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../backend" && pwd)/wrangler.jsonc"
URL=$(sed -n 's/.*"AI_API_URL": *"\([^"]*\)".*/\1/p' "$CFG"); MODEL=$(sed -n 's/.*"AI_MODEL": *"\([^"]*\)".*/\1/p' "$CFG")
[[ -n "${AI_API_KEY:-}" ]] || { echo "ERROR: AI_API_KEY secret is not set." >&2; exit 1; }
BODY=$(mktemp); CODE=$(curl -sS -m 30 -o "$BODY" -w '%{http_code}' "$URL" -H "content-type: application/json" -H "authorization: Bearer $AI_API_KEY" \
  -d "{\"model\":\"$MODEL\",\"max_tokens\":1,\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}]}") || CODE=000
if [[ "$CODE" == 200 ]]; then echo "AI key OK (model=$MODEL)"; exit 0; fi
MSG=$(jq -r '(.[0].error // .error // {}).message // empty' "$BODY" 2>/dev/null || true)
echo "ERROR: AI provider rejected the check: HTTP $CODE${MSG:+ — $MSG} (model=$MODEL)" >&2; exit 1
