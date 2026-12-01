# SLIDE BRIEF — TUẦN 13: TRIỂN KHAI API CỐT LÕI (DÀNH CHO AGENT TẠO SLIDE)

Tài liệu này cung cấp đầy đủ cấu trúc, nội dung, dữ liệu thực và chỉ dẫn thiết kế để tạo bộ **6 slide** (nằm trong chuẩn 5–7 slide của yêu cầu Tuần 13, trọng tâm là **Live Demo**).

---

## 1. Quy chuẩn thiết kế chung
- **Tỉ lệ**: 16:9 Widescreen.
- **Phong cách**: Technical Dark Slate / Navy (`#0F172A` nền chính, `#1E293B` thẻ nội dung, `#38BDF8` màu nhấn chính, `#34D399` xanh PASS, `#F87171` đỏ lỗi).
- **Nguyên tắc trình bày**: Ngắn gọn, mỗi bullet tối đa 1–2 dòng, ưu tiên sơ đồ kiến trúc, bảng đối chiếu và terminal/API response thực tế.
- **Lưu ý ngôn ngữ**: Không nhắc tên prover ngoài (giữ nguyên tên `constraint-verifier`) và tuyệt đối không lộ bất kỳ API key/secret nào trên slide.

---

## 2. Chi tiết từng Slide (6 Slides)

### Slide 1 — Trang bìa: Tuần 13 | Triển khai API Cốt lõi
- **Mục tiêu**: Giới thiệu nhanh dự án, nhóm, trạng thái hoàn thành (~50–55% MVP) và 2 URL live đã tách riêng Frontend/Backend.
- **Nội dung trên slide**:
  - Tiêu đề lớn: **LexIDE SOA Linter — Triển khai API Cốt lõi (Tuần 13)**
  - Phụ đề: *Kiến trúc Hướng dịch vụ (INT3503E_2) · Nhóm 12*
  - 2 pill nổi bật:
    - **Frontend Live**: `https://lexide-soa-frontend.nampe.workers.dev`
    - **Gateway Live**: `https://lexide-soa-gateway.nampe.workers.dev`
  - Footer: *Cloudflare Workers · D1 · KV · Queues · Service Bindings (100% tách biệt khỏi `INT3011E_6`)*
- **Gợi ý bố cục**: Nền tối tối giản, sơ đồ 3 Backend Workers + 1 Frontend Worker bên phải.

### Slide 2 — Tiếp thu góp ý Tuần 12 & Kiến trúc SOA
- **Mục tiêu**: Cho giảng viên thấy nhóm đã tiếp thu góp ý và tách rõ `backend/` + `frontend/` với 3 Backend Workers cốt lõi.
- **Nội dung trên slide**:
  - **Cột trái (3 điểm thay đổi chính)**:
    - Tách monolith → **3 Backend Workers + 1 Frontend Worker** (`gateway` public; `identity` & `library` `workers_dev: false`).
    - **Contract-First**: OpenAPI 3.1 + auto-bundle `gateway.yaml` (loại bỏ `/internal/*`) + AsyncAPI 3.0.
    - **Cô lập 100% tài nguyên**: bộ `lexide-soa-*` (2 D1, 2 KV, Queues/DLQ) tách rời `INT3011E_6`.
  - **Cột phải (Sơ đồ kiến trúc)**:
    - `Frontend Worker` → `lexide-soa-gateway` → Service Bindings tới `identity-service` (`D1` + `KV`) & `library-service` (`D1`) + Queues (`workspace-events`, `document-events`).
- **Speaker Notes**: Nhấn mạnh nhóm ghim `rule-engine-service` (Tầng 0 chưng cất), `analysis-orchestrator` và `ai-inference-service` sang Tuần 14 (`feat/week2-rule-ai-pipeline`) để bảo đảm lõi SOA Tuần 13 chạy ổn định 100%.

### Slide 3 — Database, Xác thực RS256 JWKS & Bảo vệ Tài nguyên
- **Mục tiêu**: Trình bày Database-per-Service và cơ chế bảo mật stateless chuẩn SOA.
- **Nội dung trên slide**:
  - **2 D1 Databases độc lập**: `lexide-soa-identity-db`, `lexide-soa-library-db` (kèm bảng `outbox_events` / `idempotency_keys`).
  - **Xác thực RS256 JWT + JWKS**: `identity-service` ký JWT & phát hành `/.well-known/jwks.json`; `gateway` cache public key để verify **stateless** + xoay vòng `refresh_token` trong body.
  - **Phân quyền & Lỗi chuẩn**: Kiểm tra `X-Workspace-Id` qua `/internal/v1/workspaces/{id}/authorize`; mọi lỗi trả `application/problem+json` (RFC 9457) kèm `correlation_id`.
- **Gợi ý bố cục**: Sơ đồ luồng 4 bước: `Client` → `Gateway (JWKS verify + Authz)` → `Service` → `D1`.

### Slide 4 — LIVE DEMO: Luồng nghiệp vụ End-to-End (Trọng tâm)
- **Mục tiêu**: Dẫn dắt phần demo trực tiếp trên API thật & DB thật (4 thao tác happy path + 3 negative cases).
- **Nội dung trên slide**:
  - **Happy Path (4 bước liên tiếp)**:
    1. `POST /api/v1/auth/register` (`Idempotency-Key`) + `login` + `refresh` → nhận & xoay vòng RS256 `access_token`.
    2. `POST /api/v1/workspaces` → tạo workspace cô lập.
    3. `POST /api/v1/documents` → nạp `CORPUS` & `DRAFT`, xem cây `outline` (Chương/Điều/Khoản).
    4. `PUT /api/v1/documents/{id}` & `GET /versions` → tăng `version: 2` và kiểm tra lịch sử phiên bản.
  - **Negative Cases (Kiểm soát lỗi & phân quyền)**:
    - Thiếu JWT → `401 Unauthorized` (RFC 9457) · Truy cập `/internal/v1/*` → `404 Not Found` · Trùng `Idempotency-Key` khác payload → `409 Conflict`.
- **Gợi ý bố cục**: Chia 2 thẻ lớn trái/phải (`Happy Path` màu xanh dương/lục, `Negative Cases` màu đỏ/vàng).

### Slide 5 — Kiểm thử tự động & Đối chiếu OpenAPI Contract
- **Mục tiêu**: Chứng minh chất lượng API bằng số liệu kiểm thử thực tế.
- **Nội dung trên slide (Bảng bằng chứng)**:
  - **OpenAPI & AsyncAPI Lint** (`@redocly/cli`, `@asyncapi/cli`): **0 errors, 0 warnings**.
  - **TypeScript Strict** (`tsc --noEmit` 3 backend Workers + frontend): **0 errors**.
  - **Unit & AJV Contract Tests** (`bun test` đối chiếu response thật với `gateway.yaml`): **5/5 backend pass (90 assertions)** + **1/1 frontend pass (4 assertions)**.
  - **Wrangler Multi-Worker E2E** (`./scripts/e2e.sh` trên 3 Workers + 2 D1): **PASS**.

### Slide 6 — Tiến độ 5 Nhánh / 5 Thành viên & Kế hoạch Tuần 14
- **Mục tiêu**: Minh bạch đóng góp từng thành viên và lộ trình hoàn thiện AI ở Tuần 14.
- **Nội dung trên slide**:
  - **Bảng 5 nhánh tuyến tính (Tuần 13)**:
    - `feat/c1-contracts-workspace` — Contracts OpenAPI/AsyncAPI & ADRs
    - `feat/c2-identity-service` — Auth RS256 JWKS, Refresh Rotation, Workspaces
    - `feat/c3-library-service` — Corpus/Draft CRUD, `.docx` import, `parser.ts`
    - `feat/c4-api-gateway` — Gateway CORS, JWKS, Authz, KV Rate Limit, `/internal/*` 404
    - `feat/c5-frontend-tests-docs` — Frontend Worker, AJV Contract Tests, Wrangler E2E & Docs
  - **Kế hoạch Tuần 14** (đã ghim sẵn trên `feat/week2-rule-ai-pipeline`):
    - Bật `rule-engine-service` (Tầng 0 chưng cất + `constraint-verifier`), `ai-inference-service` (Gemini Tier 1 + Tier 2), và `analysis-orchestrator` (SSE + chế độ lùi `DEGRADED` khi AI lỗi 503).

---

## 3. Prompt gợi ý để giao cho Agent làm Slide
> "Hãy đọc file `project/docs/WEEK13-SLIDE-BRIEF.md` và tạo bộ 6 slide thuyết trình (16:9, phong cách dark-navy kỹ thuật, không chứa secret) bám sát nội dung, bảng số liệu và kịch bản Live Demo trong brief."
