# Giới hạn & Ranh giới Tuần 13 vs Tuần 14

## Phạm vi Tuần 13 (3 Backend Workers + 1 Frontend Worker)
- Đã hoàn thiện và chạy end-to-end trên Cloudflare Workers / Wrangler:
  - `gateway` (`lexide-soa-gateway`)
  - `identity-service` (`lexide-soa-identity`, D1 `lexide-soa-identity-db`, KV `lexide-soa-identity-kv`)
  - `library-service` (`lexide-soa-library`, D1 `lexide-soa-library-db`)
  - `frontend` (`lexide-soa-frontend`)

## Phần ghim sang Tuần 14 (`feat/week2-rule-ai-pipeline`)
- `rule-engine-service` (Tầng 0 quy tắc chưng cất + `constraint-verifier`): ghim sang Tuần 14 cùng pipeline phân tích.
- `ai-inference-service` (Tầng 1/2 Gemini, quota, circuit breaker, cache nhóm Điều): ghim sang Tuần 14.
- `analysis-orchestrator` (điều phối 3 tầng, SSE, chế độ lùi `DEGRADED`): ghim sang Tuần 14.
