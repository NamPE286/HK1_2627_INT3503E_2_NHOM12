#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_JOIN="$(mktemp /tmp/lexide-gateway-join.XXXXXX.yaml)"
trap 'rm -f "$TMP_JOIN"' EXIT

cd "$SCRIPT_DIR"

npx --yes @redocly/cli join \
    --without-x-tag-groups \
    openapi/gateway-service.yaml \
    openapi/identity-service.yaml \
    openapi/library-service.yaml \
    openapi/analysis-orchestrator.yaml \
    -o "$TMP_JOIN"

npx --yes @redocly/cli bundle \
    "$TMP_JOIN" \
    --config redocly.yaml \
    --remove-unused-components \
    -o openapi/gateway.yaml

echo "Generated openapi/gateway.yaml successfully."
