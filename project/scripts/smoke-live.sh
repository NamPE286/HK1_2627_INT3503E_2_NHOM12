#!/usr/bin/env bash
set -euo pipefail

BACKEND_URL="${1:-https://lexide-backend.nampe.workers.dev}"
FRONTEND_URL="${2:-https://lexide-frontend.nampe.workers.dev}"
RUN_ID="$(date +%s)-$$"
EMAIL="smoke-${RUN_ID}@lexide.vn"
PASSWORD="Password123!"

echo "Running live smoke tests:"
echo "  Backend : $BACKEND_URL"
echo "  Frontend: $FRONTEND_URL"

# 1. Backend system & JWKS checks
curl -sf "$BACKEND_URL/" | grep -q '"service":"lexide-backend"'
curl -sf "$BACKEND_URL/healthz" | grep -q '"status":"ok"'
READY_JSON="$(curl -sf "$BACKEND_URL/ready")"
echo "Ready: $READY_JSON"
echo "$READY_JSON" | grep -q '"db":"ok"'
echo "$READY_JSON" | grep -q '"jwks":"ok"'
curl -sf "$BACKEND_URL/.well-known/jwks.json" | grep -q '"alg":"RS256"'

# 2. CORS preflight
CORS_HEADERS="$(curl -s -D - -o /dev/null -X OPTIONS "$BACKEND_URL/api/v1/documents" \
    -H "Origin: $FRONTEND_URL" \
    -H "Access-Control-Request-Method: GET")"
echo "$CORS_HEADERS" | grep -qi '^HTTP/.* 204'
echo "$CORS_HEADERS" | grep -qi '^access-control-allow-origin:'

# 3. Register with Idempotency-Key + replay + 409 conflict
REG_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: smoke-reg-${RUN_ID}" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"full_name\":\"Smoke Tester\"}")"
USER_ID="$(echo "$REG_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"

REPLAY_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: smoke-reg-${RUN_ID}" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"full_name\":\"Smoke Tester\"}")"
REPLAY_ID="$(echo "$REPLAY_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
[[ "$USER_ID" == "$REPLAY_ID" ]]

CONFLICT_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BACKEND_URL/api/v1/auth/register" \
    -H "content-type: application/json" \
    -H "idempotency-key: smoke-reg-${RUN_ID}" \
    -d "{\"email\":\"other-${RUN_ID}@lexide.vn\",\"password\":\"$PASSWORD\",\"full_name\":\"Other\"}")"
[[ "$CONFLICT_STATUS" == "409" ]]

# 4. Login + Refresh rotation + reuse detection
LOGIN_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/auth/login" \
    -H "content-type: application/json" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")"
REFRESH_TOKEN="$(echo "$LOGIN_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.refresh_token);')"

ROTATE_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/auth/refresh" \
    -H "content-type: application/json" \
    -d "{\"refresh_token\":\"$REFRESH_TOKEN\"}")"
NEW_REFRESH="$(echo "$ROTATE_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.refresh_token);')"
[[ -n "$NEW_REFRESH" ]]

REUSE_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BACKEND_URL/api/v1/auth/refresh" \
    -H "content-type: application/json" \
    -d "{\"refresh_token\":\"$REFRESH_TOKEN\"}")"
[[ "$REUSE_STATUS" == "401" ]]

# 5. Fresh login + /api/v1/auth/me
LOGIN2_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/auth/login" \
    -H "content-type: application/json" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")"
ACCESS_TOKEN="$(echo "$LOGIN2_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.access_token);')"
ACTIVE_REFRESH="$(echo "$LOGIN2_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.refresh_token);')"

curl -sf "$BACKEND_URL/api/v1/auth/me" \
    -H "authorization: Bearer $ACCESS_TOKEN" | grep -q "\"email\":\"$EMAIL\""

# 6. Workspaces CRUD
WS_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/workspaces" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -d "{\"name\":\"Smoke Workspace ${RUN_ID}\"}")"
WS_ID="$(echo "$WS_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
curl -sf "$BACKEND_URL/api/v1/workspaces" \
    -H "authorization: Bearer $ACCESS_TOKEN" | grep -q "$WS_ID"

# 7. Documents CRUD, outline, versions
curl -sf -X POST "$BACKEND_URL/api/v1/documents" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Luật nền smoke","kind":"CORPUS","content":"Điều 1. Phạm vi\n1. Quy định chung."}' >/dev/null

DOC_RES="$(curl -sf -X POST "$BACKEND_URL/api/v1/documents" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Dự thảo smoke","kind":"DRAFT","content":"Chương I. QUY ĐỊNH CHUNG\nĐiều 1. Xử phạt\n1. Phạt tiền từ 1.000.000 đồng."}' )"
DOC_ID="$(echo "$DOC_RES" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.id);')"
echo "$DOC_RES" | grep -q '"outline"'

UPD_RES="$(curl -sf -X PUT "$BACKEND_URL/api/v1/documents/$DOC_ID" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" \
    -d '{"title":"Dự thảo smoke v2","content":"Điều 1. Xử phạt\n1. Phạt tiền từ 2.000.000 đồng."}' )"
echo "$UPD_RES" | grep -q '"version":2'

curl -sf "$BACKEND_URL/api/v1/documents/$DOC_ID/versions" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" | grep -q '"version":2'

curl -sf "$BACKEND_URL/api/v1/documents/$DOC_ID/outline?version=1" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" | grep -q '"version":1'

# 8. Cleanup smoke data
curl -sf -X DELETE "$BACKEND_URL/api/v1/documents/$DOC_ID" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID" >/dev/null
DELETED_DOC_STATUS="$(curl -s -o /dev/null -w "%{http_code}" "$BACKEND_URL/api/v1/documents/$DOC_ID" \
    -H "authorization: Bearer $ACCESS_TOKEN" \
    -H "x-workspace-id: $WS_ID")"
[[ "$DELETED_DOC_STATUS" == "404" ]]

DEL_WS_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$BACKEND_URL/api/v1/workspaces/$WS_ID" \
    -H "authorization: Bearer $ACCESS_TOKEN")"
[[ "$DEL_WS_STATUS" == "204" ]]

GET_WS_STATUS="$(curl -s -o /dev/null -w "%{http_code}" "$BACKEND_URL/api/v1/workspaces/$WS_ID" \
    -H "authorization: Bearer $ACCESS_TOKEN")"
[[ "$GET_WS_STATUS" == "403" ]]

LOGOUT_STATUS="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BACKEND_URL/api/v1/auth/logout" \
    -H "content-type: application/json" \
    -d "{\"refresh_token\":\"$ACTIVE_REFRESH\"}")"
[[ "$LOGOUT_STATUS" == "204" ]]

# 9. Negative security probes
UNAUTH_HEADERS="$(curl -s -D - -o /dev/null "$BACKEND_URL/api/v1/documents")"
echo "$UNAUTH_HEADERS" | grep -qi '^HTTP/.* 401'
echo "$UNAUTH_HEADERS" | grep -qi 'application/problem+json'

INTERNAL_HEADERS="$(curl -s -D - -o /dev/null "$BACKEND_URL/internal/v1/documents")"
echo "$INTERNAL_HEADERS" | grep -qi '^HTTP/.* 404'
echo "$INTERNAL_HEADERS" | grep -qi 'application/problem+json'

# 10. Frontend Worker checks
CFG_JSON="$(curl -sf "$FRONTEND_URL/config.json")"
echo "Frontend config.json: $CFG_JSON"
echo "$CFG_JSON" | bun -e "const d = JSON.parse(await Bun.stdin.text()); if (d.api_base_url !== '$BACKEND_URL') process.exit(1);"

HOME_HEADERS="$(curl -s -D - -o /dev/null "$FRONTEND_URL/")"
echo "$HOME_HEADERS" | grep -qi '^HTTP/.* 200'
echo "$HOME_HEADERS" | grep -qi 'text/html'

SPA_HEADERS="$(curl -s -D - -o /dev/null "$FRONTEND_URL/workspace/smoke-spa-check")"
echo "$SPA_HEADERS" | grep -qi '^HTTP/.* 200'
echo "$SPA_HEADERS" | grep -qi 'text/html'

echo "ALL LIVE SMOKE CHECKS PASSED!"
