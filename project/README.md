# LexIDE SOA — Hệ thống Quản lý & Kiểm lỗi Văn bản Luật theo Kiến trúc Hướng dịch vụ

Hệ thống SOA chạy hoàn toàn trên **Cloudflare Workers / Wrangler** (tách riêng `project/frontend/` và `project/backend/`, **không dùng Docker**), dùng Cloudflare D1, KV, Queues và Service Bindings.

## Phạm vi Tuần 13 (5 nhánh tuyến tính cho 5 thành viên)
- `feat/c1-contracts-workspace`: Hợp đồng OpenAPI 3.1 (`gateway-service`, `identity-service`, `library-service`, `gateway.yaml`), AsyncAPI 3.0 (`workspace.*`, `document.*`), ADR (`docs/DESIGN-DECISIONS.md`).
- `feat/c2-identity-service`: `lexide-soa-identity` (D1 `lexide-soa-identity-db`, KV `lexide-soa-identity-kv`, RS256 JWT/JWKS, refresh rotation, workspace, outbox).
- `feat/c3-library-service`: `lexide-soa-library` (D1 `lexide-soa-library-db`, CRUD phiên bản văn bản `CORPUS`/`DRAFT`, import `.txt`/`.docx`, tách cây Chương/Điều/Khoản, outbox).
- `feat/c4-api-gateway`: `lexide-soa-gateway` (CORS, xác thực RS256 qua JWKS, kiểm tra thành viên workspace, rate limit KV, chặn `/internal/*` 404).
- `feat/c5-frontend-tests-docs`: Frontend Worker (`lexide-soa-frontend`), AJV contract tests, script Wrangler 3-Worker (`migrate-local.sh`, `dev-wrangler.sh`, `e2e.sh`), báo cáo & slide brief Tuần 13.

> **Phần ghim cho Tuần 14 (`feat/week2-rule-ai-pipeline`)**: `rule-engine-service` (Tầng 0 chưng cất + `constraint-verifier`), `ai-inference-service` (Tầng 1/2 Gemini), và `analysis-orchestrator` (điều phối 3 tầng, SSE, chế độ `DEGRADED`) được ghim sang tuần sau.

## Chạy cục bộ (Wrangler, không Docker)

```bash
cd project/backend
bun install
bun run contracts:lint
bun test services/ tests/
./scripts/e2e.sh
```

Chạy Frontend Worker (SvelteKit VSCode IDE):
```bash
cd project/frontend
bun install
bun run typecheck
bun test
bun run dev:worker
```
