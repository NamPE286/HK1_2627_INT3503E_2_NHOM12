#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$(mktemp -d /tmp/lexide-soa-e2e.XXXXXX)"
LOG_FILE="$(mktemp /tmp/lexide-soa-wrangler.XXXXXX.log)"
PORT="${E2E_PORT:-8080}"
BASE="http://127.0.0.1:${PORT}"

cleanup() {
    local exit_code=$?
    if [[ $exit_code -ne 0 && -f "${LOG_FILE:-}" ]]; then
        echo "=== Wrangler log ($LOG_FILE) ===" >&2
        cat "$LOG_FILE" >&2 || true
    fi
    if [[ -n "${WRANGLER_PID:-}" ]]; then
        kill "$WRANGLER_PID" 2>/dev/null || true
        wait "$WRANGLER_PID" 2>/dev/null || true
    fi
    rm -rf "$STATE_DIR" "$LOG_FILE"
}
trap cleanup EXIT

export WRANGLER_STATE_DIR="$STATE_DIR"
"$ROOT_DIR/scripts/migrate-local.sh"

npx wrangler dev \
    --port "$PORT" \
    --persist-to "$STATE_DIR" \
    -c "$ROOT_DIR/services/gateway/wrangler.jsonc" \
    -c "$ROOT_DIR/services/identity-service/wrangler.jsonc" \
    -c "$ROOT_DIR/services/library-service/wrangler.jsonc" \
    >"$LOG_FILE" 2>&1 &
WRANGLER_PID=$!

echo "Waiting for Wrangler 3-Worker gateway on $BASE ..."
for _ in $(seq 1 45); do
    if curl -sf "$BASE/healthz" >/dev/null 2>&1; then
        break
    fi
    sleep 1
done

curl -sf "$BASE/healthz" | grep -q '"status":"ok"'
READY_JSON="$(curl -sf "$BASE/ready")"
echo "Ready: $READY_JSON"
echo "$READY_JSON" | grep -q '"identity_jwks":"ok"'
echo "$READY_JSON" | grep -q '"library":"ok"'

# 1. Register with Idempotency-Key + replay + conflict
REG_RES="$(curl -sf -X POST "$BASE/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: e2e-reg-001" \
    -d '{"email":"e2e@lexide.vn","password":"Password123!","full_name":"E2E Tester"}')"
USER_ID="$(echo "$REG_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
REPLAY_RES="$(curl -sf -X POST "$BASE/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: e2e-reg-001" \
    -d '{"email":"e2e@lexide.vn","password":"Password123!","full_name":"E2E Tester"}')"
REPLAY_ID="$(echo "$REPLAY_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
[[ "$USER_ID" == "$REPLAY_ID" ]]

CONFLICT_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: e2e-reg-001" \
    -d '{"email":"other@lexide.vn","password":"Password123!","full_name":"Other"}')"
[[ "$CONFLICT_STATUS" == "409" ]]

# 2. Login + Refresh rotation
LOGIN_RES="$(curl -sf -X POST "$BASE/api/v1/auth/login" \
    -H "content-type: application/json" \
    -d '{"email":"e2e@lexide.vn","password":"Password123!"}')"
ACCESS_TOKEN="$(echo "$LOGIN_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.access_token);')"
REFRESH_TOKEN="$(echo "$LOGIN_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.refresh_token);')"

ROTATE_RES="$(curl -sf -X POST "$BASE/api/v1/auth/refresh" \
    -H "content-type: application/json" \
    -d "{\"refresh_token\":\"$REFRESH_TOKEN\"}")"
NEW_ACCESS="$(echo "$ROTATE_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.access_token);')"
[[ -n "$NEW_ACCESS" ]]

OLD_REFRESH_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/v1/auth/refresh" \
    -H "content-type: application/json" \
    -d "{\"refresh_token\":\"$REFRESH_TOKEN\"}")"
[[ "$OLD_REFRESH_STATUS" == "401" ]]

# 3. Create workspace
WS_RES="$(curl -sf -X POST "$BASE/api/v1/workspaces" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $NEW_ACCESS" \
    -d '{"name":"E2E Week-13 Workspace"}')"
WS_ID="$(echo "$WS_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"

# 4. Upload CORPUS + create DRAFT + update v2 + check outline & versions
curl -sf -X POST "$BASE/api/v1/documents" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $NEW_ACCESS" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Luật Giao thông nền","kind":"CORPUS","content":"Điều 1. Phạm vi điều chỉnh\n1. Quy định giao thông."}' >/dev/null

DOC_RES="$(curl -sf -X POST "$BASE/api/v1/documents" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $NEW_ACCESS" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Dự thảo Nghị định","kind":"DRAFT","content":"Chương I. QUY ĐỊNH CHUNG\nĐiều 1. Xử phạt\n1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng."}' )"
DOC_ID="$(echo "$DOC_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
echo "$DOC_RES" | grep -q '"outline"'

UPD_RES="$(curl -sf -X PUT "$BASE/api/v1/documents/$DOC_ID" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $NEW_ACCESS" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Dự thảo Nghị định v2","content":"Điều 1. Xử phạt\n1. Phạt tiền từ 1.000.000 đồng đến 2.000.000 đồng."}' )"
echo "$UPD_RES" | grep -q '"version":2'

VER_RES="$(curl -sf "$BASE/api/v1/documents/$DOC_ID/versions" \
    -H "authorization: Bearer $NEW_ACCESS" \
    -H "x-workspace-id: $WS_ID")"
echo "$VER_RES" | grep -q '"version":2'

# 5. Negative checks: 401 unauthenticated + 404 /internal/*
UNAUTH_STATUS="$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/v1/documents")"
[[ "$UNAUTH_STATUS" == "401" ]]

INTERNAL_STATUS="$(curl -s -o /dev/null -w "%{http_code}" "$BASE/internal/v1/documents")"
[[ "$INTERNAL_STATUS" == "404" ]]

echo "ALL WEEK-13 3-WORKER WRANGLER E2E CHECKS PASSED!"
