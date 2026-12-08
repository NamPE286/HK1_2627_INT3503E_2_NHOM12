#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_URL="${1:-https://lexide-backend.nampe.workers.dev}"
FRONTEND_URL="${2:-https://lexide-frontend.nampe.workers.dev}"

exec bun "$SCRIPT_DIR/smoke.ts" --live --backend "$BACKEND_URL" --frontend "$FRONTEND_URL"
