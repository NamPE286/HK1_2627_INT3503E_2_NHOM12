# LexIDE SOA Linter — Bộ kiểm lỗi văn bản luật 3 tầng theo Kiến trúc Hướng dịch vụ (Cloudflare Workers + Wrangler)

Tái cài đặt bộ kiểm lỗi văn bản pháp luật 3 tầng (**LexIDE**) thành hệ thống 6 dịch vụ tự trị chạy hoàn toàn trên **Cloudflare Workers + Wrangler** (D1, KV, Queues, Service Bindings — **không sử dụng Docker**), lấy AI làm lõi kết hợp kiểm chứng ràng buộc tất định.

---

## 1. Kiến trúc hệ thống

```mermaid
flowchart LR
    Client["Client / Demo UI (/demo)"] -->|HTTP + SSE :8080| GW["gateway\n(Wrangler Primary Worker)\nJWT RS256 JWKS, Rate Limit, Correlation-Id"]

    GW -->|Service Binding| ID["identity-service\n(Worker + D1 identity_db + KV RS256)"]
    GW -->|Service Binding| LIB["library-service\n(Worker + D1 library_db)\n.txt/.docx + parser.ts"]
    GW -->|Service Binding| ORCH["analysis-orchestrator\n(Worker + D1 analysis_db)\nSync Tier 0 + SSE + Semantic Dedup"]

    ORCH -->|Sync HTTP <300ms\nPOST /internal/v1/lint/static| RULE["rule-engine-service\n(Internal Worker + KV CORPUS_CACHE)\nTier 0 + constraint-verifier.ts"]
    ORCH -->|Outbox -> Queue\nanalysis-requested| AI["ai-inference-service\n(Internal Worker + D1 ai_db + KV AI_CACHE)\nTier 1 Decisions + Tier 2 Flash-Lite\nQuota + Circuit Breaker"]

    AI -->|Queue\nai-findings-proposed| RULE
    AI -->|Queue\nanalysis-results\nai.unavailable| ORCH
    RULE -->|Queue\nanalysis-results\nanalysis.verified| ORCH

    LIB -->|Outbox -> Queue\ndocument-events| RULE
    ID -->|Outbox -> Queue\nworkspace-events| RULE
    AI -.->|AI_MODE=live| GEMINI["Google Gemini API\n/v1beta/decisions\n/v1/interactions"]
```

### Bảng dịch vụ & phạm vi dữ liệu

| Service | Vai trò | Lưu trạng thái | API công khai |
|---|---|---|---|
| `gateway` | Định tuyến, xác thực JWT RS256 qua JWKS cache, kiểm tra thành viên workspace, rate limit, `X-Correlation-Id`, phục vụ `/demo` | KV `GATEWAY_KV` | Có (`:8080`) |
| `identity-service` | Đăng ký/đăng nhập, phát hành JWT RS256 + JWKS, xoay vòng refresh token trong body, quản lý workspace & RBAC | D1 `identity_db` + KV `IDENTITY_KV` | Qua `gateway` |
| `library-service` | CRUD văn bản nền (`CORPUS`) & dự thảo (`DRAFT`), phiên bản tăng dần, nhập `.txt/.docx`, tách Chương/Điều/Khoản (`parser.ts`), outbox | D1 `library_db` | Qua `gateway` |
| `rule-engine-service` | Tầng 0 tất định (kẽ hở, ngưỡng trong/xuyên Điều, khung phạt, dẫn chiếu liên văn bản) + bộ kiểm chứng `constraint-verifier.ts` (`PROVED/REFUTED/UNVERIFIABLE`) | KV `CORPUS_CACHE` (không lưu DB nghiệp vụ) | Nội bộ (`/internal/v1` + Queues) |
| `ai-inference-service` | Tầng 1 (`gemini-decision-1` đọc đủ nội dung, phân lô mọi nhóm) + Tầng 2 (`gemini-3.5-flash-lite`), cổng nguyên văn + cổng workspace, quota, cache nhóm sạch & nghi, circuit breaker | D1 `ai_db` + KV `AI_CACHE` | Nội bộ (`/internal/v1` + Queues) |
| `analysis-orchestrator` | API `/api/v1/lint`, máy trạng thái `STATIC_DONE -> AI_RUNNING -> COMPLETED | DEGRADED | FAILED`, khử trùng theo ngữ nghĩa, chấm điểm, lịch sử run, SSE | D1 `analysis_db` | Qua `gateway` |

---

## 2. Cấu trúc tách biệt Backend & Frontend

```text
project/
├── ai-rules/                  # Quy tắc bắt buộc của repo
├── docs/                      # DESIGN-DECISIONS.md, LIMITATIONS.md
├── backend/                   # 6 Cloudflare Workers (chỉ lexide-soa-gateway mở public)
│   ├── contracts/             # OpenAPI 3.1 + AsyncAPI 3.0 + types.ts
│   ├── services/
│   │   ├── gateway/           # lexide-soa-gateway (workers_dev: true, CORS)
│   │   ├── identity-service/  # lexide-soa-identity (workers_dev: false, D1 lexide-soa-identity-db)
│   │   ├── library-service/   # lexide-soa-library (workers_dev: false, D1 lexide-soa-library-db)
│   │   ├── rule-engine-service/ # lexide-soa-rule-engine (workers_dev: false, KV lexide-soa-corpus-cache)
│   │   ├── ai-inference-service/ # lexide-soa-ai-inference (workers_dev: false, D1 lexide-soa-ai-db)
│   │   └── analysis-orchestrator/ # lexide-soa-orchestrator (workers_dev: false, D1 lexide-soa-analysis-db)
│   ├── scripts/               # migrate-local.sh, migrate-remote.sh, dev-wrangler.sh, deploy-backend.sh, e2e.sh
│   └── tests/                 # contract.test.ts (AJV)
└── frontend/                  # Worker độc lập phục vụ UI tĩnh + /config.json
    ├── public/index.html
    ├── src/index.ts
    └── scripts/deploy-frontend.sh
```

### URL đã deploy trên Cloudflare (tách biệt hoàn toàn với `INT3011E_6`)
- **Frontend**: `https://lexide-soa-frontend.nampe.workers.dev`
- **Backend API Gateway**: `https://lexide-soa-gateway.nampe.workers.dev`
- **5 Worker nội bộ** (`lexide-soa-identity`, `lexide-soa-library`, `lexide-soa-rule-engine`, `lexide-soa-ai-inference`, `lexide-soa-orchestrator`): `workers_dev: false`, `preview_urls: false` — chỉ giao tiếp qua Service Bindings & Cloudflare Queues.
- **Tài nguyên riêng**: 4 D1 (`lexide-soa-*-db`), 4 KV (`lexide-soa-*`), 12 Queues (`lexide-soa-*`) — không dùng chung bất kỳ D1/KV/Queue/Worker nào với `int3011e-*` hay `soanluat-*`.

## 3. Cách chạy & Deploy riêng

### Cài phụ thuộc
```bash
cd project/backend && bun install
cd ../frontend && bun install
```

### Chạy local trên Wrangler (không cần Docker)
```bash
# Terminal 1: 6 backend Workers (http://localhost:8080)
cd project/backend && AI_MODE=mock ./scripts/dev-wrangler.sh

# Terminal 2: Frontend Worker (http://localhost:8788)
cd project/frontend && bun run dev
```

### Deploy riêng Backend & Frontend lên Cloudflare
```bash
# 1. Backend (migrate 4 D1 remote + deploy 6 Workers theo thứ tự Service Bindings)
cd project/backend
./scripts/migrate-remote.sh
./scripts/deploy-backend.sh

# 2. Frontend (deploy Worker độc lập trỏ tới gateway)
cd project/frontend
./scripts/deploy-frontend.sh
```

### Chạy ở chế độ `live` (gọi Gemini API thật)
1. Tạo tệp `.dev.vars` (đã nằm trong `.gitignore`, **không bao giờ commit**):
   ```bash
   cp .env.example .dev.vars
   # Sửa GEMINI_API_KEY=<khóa thật> và AI_MODE=live trong .dev.vars
   ```
2. Khởi chạy:
   ```bash
   AI_MODE=live ./scripts/dev-wrangler.sh
   ```

### Biến môi trường chính

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `AI_MODE` | `mock` (dev/CI) hoặc `live` | Chọn bộ giả lập có thể cấu hình (`mock`) hoặc gọi Google Gemini API thật (`live`) |
| `GEMINI_API_KEY` | *(rỗng)* | Khóa API Gemini (`x-goog-api-key`), chỉ bắt buộc khi `AI_MODE=live` |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `3` | Số lỗi liên tiếp làm Circuit Breaker chuyển sang `OPEN` |
| `AI_CIRCUIT_RESET_SECONDS` | `30` | Thời gian chờ (giây) trước khi chuyển `OPEN -> HALF_OPEN` |
| `AI_DAILY_TOKEN_LIMIT` | `500000` | Hạn mức token AI hằng ngày cho từng workspace |
| `AI_TIMEOUT_MS` | `20000` | Timeout cứng (ms) cho mỗi lệnh gọi Gemini |
| `AI_MAX_RETRIES` | `2` | Số lần retry exponential backoff cho lỗi 429/5xx/timeout |
| `RATE_LIMIT_MAX_PER_MIN` | `300` | Ngưỡng rate limit tại `gateway` theo IP/phút |

---

## 3. Kiểm thử & xác thực hợp đồng

```bash
# 1. Sinh lại gateway.yaml & lint toàn bộ OpenAPI 3.1 + AsyncAPI 3.0
bun run contracts:build
bun run contracts:lint

# 2. Chạy toàn bộ unit test (6 service) + contract test (AJV khớp gateway.yaml)
bun test services/ tests/

# 3. Typecheck cả 6 service
for svc in gateway identity-service library-service rule-engine-service ai-inference-service analysis-orchestrator; do
    (cd "services/$svc" && npx tsc --noEmit)
done

# 4. Chạy bộ kiểm thử End-to-End đầy đủ trên Wrangler multi-worker (bao gồm DEGRADED + phục hồi)
./scripts/e2e.sh
```

---

## 4. Bảng ánh xạ: Mẫu SOA → Vị trí trong mã nguồn

| Mẫu / Nguyên tắc SOA | Cài đặt cụ thể | Vị trí trong mã nguồn |
|---|---|---|
| **Contract-First (OpenAPI 3.1 + AsyncAPI 3.0)** | Đặc tả từng service, tự động `join/bundle` ra `gateway.yaml` (loại bỏ `x-internal`), kiểm chứng bằng Redocly + AsyncAPI CLI + AJV | `contracts/common.yaml`, `contracts/openapi/*.yaml`, `contracts/build-gateway.sh`, `contracts/asyncapi.yaml`, `tests/contract.test.ts` |
| **API Gateway & Internal Isolation** | Chỉ `gateway` mở `:8080`, chặn `/internal/*`, định tuyến qua Service Bindings, xác thực JWT RS256 qua JWKS cache, rate limit KV | `services/gateway/src/index.ts`, `services/gateway/wrangler.jsonc` |
| **Database-per-Service** | 4 Cloudflare D1 cô lập (`identity_db`, `library_db`, `ai_db`, `analysis_db`); `rule-engine` chỉ giữ read-cache corpus trên KV | `services/*/wrangler.jsonc`, `services/*/migrations/0001_init.sql` |
| **Stateless Auth (RS256 + JWKS + Refresh Rotation)** | Sinh/lưu cặp khóa RS256 trong `IDENTITY_KV`, phát hành `/.well-known/jwks.json`, xoay vòng refresh token trong body & thu hồi cả family khi phát hiện dùng lại | `services/identity-service/src/crypto.ts`, `services/identity-service/src/index.ts` |
| **Sync-First + Async-Enrich (SSE)** | `POST /api/v1/lint` gọi đồng bộ `rule-engine` (<300 ms), trả ngay `STATIC_DONE`, sau đó đẩy tiến trình AI qua SSE `/api/v1/lint/runs/{runId}/events` | `services/analysis-orchestrator/src/index.ts`, `demo/index.html` |
| **Orchestration + Choreography** | `analysis-orchestrator` làm chủ máy trạng thái run; `library -> rule-engine` và `ai-inference -> rule-engine -> orchestrator` phối hợp qua Cloudflare Queues + DLQ | `services/analysis-orchestrator/src/index.ts`, `services/rule-engine-service/src/index.ts`, `services/ai-inference-service/src/index.ts` |
| **Transactional Outbox & Inbox Deduplication** | Ghi bản ghi `outbox_events` cùng transaction D1 trước khi gửi Queue; consumer khử trùng theo `event_id` (UUIDv7) trong `inbox_events` / KV | `services/*/migrations/0001_init.sql`, `handle*QueueBatch` trong `rule-engine`, `ai-inference`, `analysis-orchestrator` |
| **Circuit Breaker, Timeout, Backoff Retry & Quota** | Mạch `CLOSED -> OPEN -> HALF_OPEN` bền vững trong `ai_db`, timeout cứng, backoff retry, đếm token theo workspace/ngày | `services/ai-inference-service/src/pipeline.ts`, `services/ai-inference-service/src/index.ts` |
| **Graceful Degradation (`DEGRADED`)** | Khi AI lỗi/mở mạch/hết quota → phát `ai.unavailable` → orchestrator kết thúc run `DEGRADED` và giữ nguyên toàn bộ kết quả Tầng 0 | `services/ai-inference-service/src/index.ts`, `services/analysis-orchestrator/src/index.ts` |
| **Idempotency 2 tầng & Group-Hash Cache** | HTTP `Idempotency-Key` (trả lại cùng `run_id`, 409 nếu khác payload) + cache KV cả nhóm sạch lẫn nhóm nghi theo `group_hash` | `services/analysis-orchestrator/src/index.ts`, `services/ai-inference-service/src/pipeline.ts` |
| **Semantic Deduplication** | Hợp nhất lỗi trùng ngữ nghĩa giữa Tầng 0 và AI theo `(code, Điều, khoảng/giá trị chuẩn hóa)`, không trừ điểm hai lần | `services/analysis-orchestrator/src/dedup.ts` |
| **Observability & RFC 9457 Errors** | `X-Correlation-Id` xuyên suốt, log JSON có cấu trúc, `/healthz`, `/ready`, `/metrics`, lỗi chuẩn `application/problem+json` | Tất cả 6 `services/*/src/index.ts` |
