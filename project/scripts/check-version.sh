#!/usr/bin/env bash
# All release versions must match: package.json ×3, OpenAPI info.version, X-API-Version constant, latest CHANGELOG entry.
set -euo pipefail; P="$(cd "$(dirname "$0")/.." && pwd)"
pkg() { sed -n 's/^    "version": "\(.*\)",/\1/p' "$P/$1"; }
ALL=$(cat <<LIST
package.json $(pkg package.json)
backend/package.json $(pkg backend/package.json)
frontend/package.json $(pkg frontend/package.json)
backend/contracts/openapi.yaml $(sed -n 's/^    version: *//p' "$P/backend/contracts/openapi.yaml" | head -1)
backend/src/lib/version.ts $(sed -n 's/^export const API_VERSION = "\(.*\)";/\1/p' "$P/backend/src/lib/version.ts")
CHANGELOG.md $(sed -n 's/^## \[\([0-9][^]]*\)\].*/\1/p' "$P/CHANGELOG.md" | head -1)
LIST
)
echo "$ALL" | awk '{ printf "  %-32s %s\n", $1, ($2 == "" ? "<missing>" : $2) }'
N=$(echo "$ALL" | awk '{ print $2 }' | sort -u | wc -l); MISSING=$(echo "$ALL" | awk 'NF < 2' | wc -l)
[[ $N -eq 1 && $MISSING -eq 0 ]] || { echo "ERROR: version mismatch" >&2; exit 1; }
echo "Version OK: $(pkg package.json)"
