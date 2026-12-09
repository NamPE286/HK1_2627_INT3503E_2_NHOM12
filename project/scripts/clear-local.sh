#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/project/backend"
FRONTEND_DIR="$ROOT_DIR/project/frontend"
STATE_DIR="${WRANGLER_STATE_DIR:-$BACKEND_DIR/.wrangler/state}"
FRONTEND_STATE_DIR="$FRONTEND_DIR/.wrangler/state"
SEED_FLAG=false

for arg in "$@"; do
    case "$arg" in
        --seed) SEED_FLAG=true ;;
        *)
            echo "Unknown option: $arg (supported: --seed)" >&2
            exit 1
            ;;
    esac
done

if [[ ! -d "$BACKEND_DIR/node_modules" ]]; then
    echo "Missing backend dependencies. Install first:" >&2
    echo "  (cd project/backend && npm install)" >&2
    exit 1
fi

if command -v lsof >/dev/null 2>&1 && [[ -d "$STATE_DIR" ]]; then
    if lsof +D "$STATE_DIR" >/dev/null 2>&1; then
        echo "Warning: Wrangler appears to be using $STATE_DIR. Stop/restart running Workers to pick up the reset DB." >&2
    fi
fi

rm -rf "$STATE_DIR"
if [[ -z "${WRANGLER_STATE_DIR:-}" ]]; then
    rm -rf "$FRONTEND_STATE_DIR"
fi

mkdir -p "$STATE_DIR"

if [[ "$SEED_FLAG" == "true" ]]; then
    WRANGLER_STATE_DIR="$STATE_DIR" "$BACKEND_DIR/scripts/seed-local.sh"
    echo "Local Wrangler state reset and seeded (state: $STATE_DIR)."
else
    WRANGLER_STATE_DIR="$STATE_DIR" "$BACKEND_DIR/scripts/migrate-local.sh"
    echo "Local Wrangler state reset to clean migrated schema (state: $STATE_DIR)."
fi
