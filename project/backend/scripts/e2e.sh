#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8080}"
BASE_URL="${GATEWAY_URL:-http://localhost:${PORT}}"
PERSIST_DIR="${PERSIST_DIR:-$(mktemp -d /tmp/lexide-wrangler-e2e.XXXXXX)}"
WRANGLER_PID=""

cleanup() {
    if [ -n "$WRANGLER_PID" ] && kill -0 "$WRANGLER_PID" 2>/dev/null; then
        echo "Stopping local Wrangler multi-worker session (PID $WRANGLER_PID)..."
        kill "$WRANGLER_PID" 2>/dev/null || true
        wait "$WRANGLER_PID" 2>/dev/null || true
    fi
    rm -rf "$PERSIST_DIR" 2>/dev/null || true
}
trap cleanup EXIT

cd "$ROOT_DIR"

echo "=== [1/9] Migrating 4 D1 databases & launching 6 Workers via Wrangler (AI_MODE=mock) ==="
PERSIST_DIR="$PERSIST_DIR" "$ROOT_DIR/scripts/migrate-local.sh"

npx wrangler dev \
    -c services/gateway/wrangler.jsonc \
    -c services/identity-service/wrangler.jsonc \
    -c services/library-service/wrangler.jsonc \
    -c services/rule-engine-service/wrangler.jsonc \
    -c services/ai-inference-service/wrangler.jsonc \
    -c services/analysis-orchestrator/wrangler.jsonc \
    --port "$PORT" \
    --persist-to "$PERSIST_DIR" \
    --var "AI_MODE:mock" \
    --var "AI_CIRCUIT_FAILURE_THRESHOLD:1" \
    > "$PERSIST_DIR/wrangler.log" 2>&1 &
WRANGLER_PID=$!

for i in $(seq 1 60); do
    if curl -fsS "$BASE_URL/healthz" >/dev/null 2>&1; then
        echo "Gateway is UP at $BASE_URL (attempt $i)."
        break
    fi
    sleep 1
done

curl -fsS "$BASE_URL/healthz" | grep -q '"status":"ok"'
curl -fsS "$BASE_URL/ready" | grep -q '"status":"ready"'
curl -fsS "$BASE_URL/" | grep -q '"service":"lexide-soa-gateway"'

# Verify internal routes are NOT exposed on gateway
INTERNAL_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/internal/v1/lint/static")
if [ "$INTERNAL_STATUS" != "404" ]; then
    echo "FAIL: Expected /internal/v1/lint/static to return 404, got $INTERNAL_STATUS"
    exit 1
fi
echo "OK: /healthz, /ready, / healthy; /internal/* blocked (404)."

echo "=== [2/9] Register -> Login (RS256 JWT) -> Create Workspace ==="
EMAIL="e2e-$(date +%s)@lexide.vn"
curl -fsS -X POST "$BASE_URL/api/v1/auth/register" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"Password123!\",\"full_name\":\"E2E Drafter\"}" >/dev/null

LOGIN_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/auth/login" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"Password123!\"}")
ACCESS_TOKEN=$(echo "$LOGIN_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

WS_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/workspaces" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -d '{"name":"E2E Traffic Law Workspace"}')
WS_ID=$(echo "$WS_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "OK: Authenticated and created workspace $WS_ID."

echo "=== [3/9] Upload 1 corpus document ==="
CORPUS_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/documents" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -d '{
        "title": "Luật Trật tự, an toàn giao thông đường bộ",
        "kind": "CORPUS",
        "doc_number": "36/2024/QH15",
        "doc_type": "Luật",
        "content": "LUẬT TRẬT TỰ, AN TOÀN GIAO THÔNG ĐƯỜNG BỘ\nSố: 36/2024/QH15\nĐiều 1. Phạm vi điều chỉnh\n1. Luật này quy định về quy tắc, phương tiện, người tham gia giao thông đường bộ."
    }')
CORPUS_ID=$(echo "$CORPUS_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "OK: Uploaded corpus document $CORPUS_ID."

echo "=== [4/9] Create draft with all 4 known defects ==="
DRAFT_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/documents" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -d '{
        "title": "Dự thảo Nghị định Xử phạt Giao thông 2026",
        "kind": "DRAFT",
        "content": "NGHỊ ĐỊNH QUY ĐỊNH XỬ PHẠT GIAO THÔNG\n\nĐiều 1. Xử phạt vi phạm tốc độ trong cùng Điều\n1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng đối với người chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.\n2. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với người chạy quá tốc độ quy định từ 15 km/h đến 20 km/h.\n\nĐiều 2. Khung phạt đảo ngược và dẫn chiếu lỗi\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm quy định tại Điều 99 của Nghị định này, trừ trường hợp đặc biệt.\n\nĐiều 5. Vượt tốc độ liên điều — mức nhẹ\n1. Phạt tiền từ 1.000.000 đồng đến 2.000.000 đồng đối với hành vi chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.\n\nĐiều 6. Vượt tốc độ liên điều — mức nặng\n1. Phạt tiền từ 5.000.000 đồng đến 7.000.000 đồng đối với hành vi chạy quá tốc độ quy định từ 15 km/h đến 20 km/h."
    }')
DRAFT_ID=$(echo "$DRAFT_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "OK: Created draft document $DRAFT_ID."

echo "=== [5/9] POST /api/v1/lint with Idempotency-Key -> assert instant Tier 0 ==="
IDEM_KEY="e2e-lint-idem-$(date +%s)"
LINT_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/lint" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -H "Idempotency-Key: $IDEM_KEY" \
    -d "{\"document_id\":\"$DRAFT_ID\",\"version\":1}")

RUN_ID=$(echo "$LINT_JSON" | python3 -c "
import sys, json
d = json.load(sys.stdin)
assert d['status'] == 'STATIC_DONE', f'Expected STATIC_DONE, got {d[\"status\"]}'
codes = [x['code'] for x in d['diagnostics']]
assert 'LP003' in codes, f'Missing LP003 in {codes}'
assert 'LG001' in codes, f'Missing LG001 in {codes}'
assert 'LG003' in codes, f'Missing LG003 in {codes}'
print(d['run_id'])
")
echo "OK: Instant Tier 0 returned run_id=$RUN_ID with LP003, LG001, LG003."

echo "=== [6/9] Replay SAME Idempotency-Key -> must return identical run_id ==="
REPLAY_JSON=$(curl -fsS -X POST "$BASE_URL/api/v1/lint" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -H "Idempotency-Key: $IDEM_KEY" \
    -d "{\"document_id\":\"$DRAFT_ID\",\"version\":1}")
REPLAY_RUN_ID=$(echo "$REPLAY_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['run_id'])")
if [ "$RUN_ID" != "$REPLAY_RUN_ID" ]; then
    echo "FAIL: Idempotency replay created different run_id ($RUN_ID vs $REPLAY_RUN_ID)"
    exit 1
fi
echo "OK: Idempotency replay returned same run_id=$REPLAY_RUN_ID."

echo "=== [7/9] Stream SSE until COMPLETED -> assert AI findings with verdict & provenance ==="
SSE_OUT=$(curl -fsS --max-time 25 \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    "$BASE_URL/api/v1/lint/runs/$RUN_ID/events")

echo "$SSE_OUT" | grep -q "event: completed"
FINAL_RUN=$(curl -fsS \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    "$BASE_URL/api/v1/lint/runs/$RUN_ID")
echo "$FINAL_RUN" | python3 -c "
import sys, json
d = json.load(sys.stdin)
assert d['status'] == 'COMPLETED', f'Expected COMPLETED, got {d[\"status\"]}'
assert d['ai_status'] == 'COMPLETED', f'Expected ai_status COMPLETED, got {d[\"ai_status\"]}'
ai_diags = [x for x in d['diagnostics'] if x['source'] == 'AI']
assert len(ai_diags) >= 1, 'Expected at least 1 AI diagnostic'
assert all(x['verdict'] in ('PROVED', 'REFUTED', 'UNVERIFIABLE') for x in ai_diags), 'Missing verdict on AI diagnostic'
assert all(x['provenance']['verified_by'] == 'rule-engine' for x in ai_diags), 'Missing rule-engine provenance'
print(f'OK: Run COMPLETED with {len(d[\"diagnostics\"])} merged diagnostics ({len(ai_diags)} AI-sourced, deduplicated={d[\"deduplicated_count\"]}).')
"

echo "=== [8/9] Resilience scenario: inject mock 503 -> assert DEGRADED preserving Tier 0 ==="
npx wrangler d1 execute lexide-soa-ai-db --local --persist-to "$PERSIST_DIR" -c services/ai-inference-service/wrangler.jsonc \
    --command "UPDATE mock_config SET mode = 'fail_503' WHERE id = 1;" >/dev/null

DEG_LINT=$(curl -fsS -X POST "$BASE_URL/api/v1/lint" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -H "Idempotency-Key: e2e-degraded-$(date +%s)" \
    -d '{"title":"Dự thảo kiểm tra chịu lỗi","content":"NGHỊ ĐỊNH KIỂM TRA CHỊU LỖI\n\nĐiều 1. Xử phạt tốc độ\n1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng đối với hành vi chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.\n2. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với hành vi chạy quá tốc độ quy định từ 15 km/h đến 20 km/h.\n\nĐiều 2. Khung phạt đảo ngược\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm Điều 88, trừ trường hợp đặc biệt."}')
DEG_RUN_ID=$(echo "$DEG_LINT" | python3 -c "import sys,json; print(json.load(sys.stdin)['run_id'])")

DEG_SSE=$(curl -fsS --max-time 25 \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    "$BASE_URL/api/v1/lint/runs/$DEG_RUN_ID/events")
echo "$DEG_SSE" | grep -q "event: degraded"

DEG_FINAL=$(curl -fsS \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    "$BASE_URL/api/v1/lint/runs/$DEG_RUN_ID")
echo "$DEG_FINAL" | python3 -c "
import sys, json
d = json.load(sys.stdin)
assert d['status'] == 'DEGRADED', f'Expected DEGRADED, got {d[\"status\"]}'
assert d['ai_status'] == 'UNAVAILABLE', f'Expected UNAVAILABLE, got {d[\"ai_status\"]}'
assert d['ai_degraded_reason'], 'Expected ai_degraded_reason'
assert len(d['diagnostics']) >= 3, 'Expected Tier 0 diagnostics preserved during DEGRADED'
print(f'OK: Run transitioned to DEGRADED (reason={d[\"ai_degraded_reason\"]}) with {len(d[\"diagnostics\"])} Tier 0 diagnostics preserved.')
"

echo "=== [9/9] Restore AI service -> assert next run reaches COMPLETED ==="
npx wrangler d1 execute lexide-soa-ai-db --local --persist-to "$PERSIST_DIR" -c services/ai-inference-service/wrangler.jsonc \
    --command "UPDATE mock_config SET mode = 'normal' WHERE id = 1; UPDATE circuit_breaker_state SET state = 'CLOSED', consecutive_failures = 0, opened_at_ms = NULL WHERE id = 1;" >/dev/null

REC_LINT=$(curl -fsS -X POST "$BASE_URL/api/v1/lint" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    -H "Idempotency-Key: e2e-recovered-$(date +%s)" \
    -d "{\"document_id\":\"$DRAFT_ID\",\"version\":1}")
REC_RUN_ID=$(echo "$REC_LINT" | python3 -c "import sys,json; print(json.load(sys.stdin)['run_id'])")

REC_SSE=$(curl -fsS --max-time 25 \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "X-Workspace-Id: $WS_ID" \
    "$BASE_URL/api/v1/lint/runs/$REC_RUN_ID/events")
echo "$REC_SSE" | grep -q "event: completed"
echo "OK: After AI recovery, run $REC_RUN_ID reached COMPLETED!"
echo "=== ALL E2E CHECKS PASSED SUCCESSFULLY ==="
