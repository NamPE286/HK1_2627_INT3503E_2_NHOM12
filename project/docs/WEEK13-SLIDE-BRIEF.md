# SLIDE BRIEF — TUẦN 13: TRIỂN KHAI API CỐT LÕI (DÀNH CHO AGENT TẠO SLIDE)

> **Lưu ý lịch sử:** Đây là bản tóm tắt slide lưu trữ của **Tuần 13** (mốc trước khi hợp nhất kiến trúc). Hiện trạng kiến trúc 2 Workers MVC và phạm vi MVP tinh gọn từ **Tuần 14** xem tại [`SRS.md`](./SRS.md) và [`DESIGN-DECISIONS.md`](./DESIGN-DECISIONS.md).

Tài liệu này cung cấp đầy đủ cấu trúc, nội dung, dữ liệu thực và chỉ dẫn thiết kế để tạo bộ **6 slide** (nằm trong chuẩn 5–7 slide của yêu cầu Tuần 13, trọng tâm là **Live Demo**).

---

## 1. Quy chuẩn thiết kế chung
- **Tỉ lệ**: 16:9 Widescreen.
- **Phong cách**: **VSCode Dark Modern** đồng bộ với giao diện IDE (`#181818` nền chrome, `#1F1F1F` nền editor, `#0078D4` màu nhấn chính, `#4EC9B0` xanh PASS, `#F14C4C` đỏ lỗi, `#CCCCCC` chữ chính).
- **Nguyên tắc trình bày**: Ngắn gọn, mỗi bullet tối đa 1–2 dòng, ưu tiên sơ đồ kiến trúc, bảng đối chiếu, screenshot IDE và API response thực tế.
- **Lưu ý ngôn ngữ**: Không nhắc tên prover ngoài (giữ nguyên tên `constraint-verifier`) và tuyệt đối không lộ bất kỳ API key/secret nào trên slide.

---

## 2. Chi tiết từng Slide (6 Slides)

### Slide 1 — Trang bìa: Tuần 13 | Triển khai API Cốt lõi
- **Mục tiêu**: Giới thiệu nhanh dự án, nhóm, trạng thái hoàn thành (~50–55% MVP) và 2 URL live đã tách riêng Frontend/Backend.
- **Nội dung trên slide**:
  - Tiêu đề lớn: **LexIDE SOA Linter — Triển khai API Cốt lõi (Tuần 13)**
  - Phụ đề: *Kiến trúc Hướng dịch vụ (INT3503E_2) · Nhóm 12*
  - 2 pill nổi bật:
    - **Frontend Live (SvelteKit VSCode IDE)**: `https://lexide-soa-frontend.nampe.workers.dev`
    - **Gateway Live**: `https://lexide-soa-gateway.nampe.workers.dev`
  - Footer: *Cloudflare Workers · SvelteKit 2 · D1 · KV · Queues · Service Bindings (100% tách biệt khỏi `INT3011E_6`)*
- **Gợi ý bố cục**: Nền tối tối giản, sơ đồ 3 Backend Workers + 1 Frontend Worker bên phải.

### Slide 2 — Tiếp thu góp ý Tuần 12 & Kiến trúc SOA
- **Mục tiêu**: Cho giảng viên thấy nhóm đã tiếp thu góp ý và tách rõ `backend/` + `frontend/` với 3 Backend Workers cốt lõi.
- **Nội dung trên slide**:
  - **Cột trái (3 điểm thay đổi chính)**:
    - Tách monolith → **3 Backend Workers + 1 SvelteKit Frontend Worker** (`gateway` public; `identity` & `library` `workers_dev: false`).
    - **Contract-First**: OpenAPI 3.1 + auto-bundle `gateway.yaml` (loại bỏ `/internal/*`) + AsyncAPI 3.0.
    - **Cô lập 100% tài nguyên**: bộ `lexide-soa-*` (2 D1, 2 KV, Queues/DLQ) tách rời `INT3011E_6`.
  - **Cột phải (Sơ đồ kiến trúc)**:
    - `Frontend Worker (SvelteKit + /config.json)` → `lexide-soa-gateway` → Service Bindings tới `identity-service` (`D1` + `KV`) & `library-service` (`D1`) + Queues (`workspace-events`, `document-events`).
- **Speaker Notes**: Nhấn mạnh nhóm ghim `rule-engine-service` (Tầng 0 chưng cất), `analysis-orchestrator` và `ai-inference-service` sang Tuần 14 (`feat/week2-rule-ai-pipeline`) để bảo đảm lõi SOA Tuần 13 chạy ổn định 100%.

### Slide 3 — Database, Xác thực RS256 JWKS & Bảo vệ Tài nguyên
- **Mục tiêu**: Trình bày Database-per-Service và cơ chế bảo mật stateless chuẩn SOA.
- **Nội dung trên slide**:
  - **2 D1 Databases độc lập**: `lexide-soa-identity-db`, `lexide-soa-library-db` (kèm bảng `outbox_events` / `idempotency_keys`).
  - **Xác thực RS256 JWT + JWKS**: `identity-service` ký JWT & phát hành `/.well-known/jwks.json`; `gateway` cache public key để verify **stateless** + xoay vòng `refresh_token` trong body.
  - **Phân quyền & Lỗi chuẩn**: Kiểm tra `X-Workspace-Id` qua `/internal/v1/workspaces/{id}/authorize`; mọi lỗi trả `application/problem+json` (RFC 9457) kèm `correlation_id`.
- **Gợi ý bố cục**: Sơ đồ luồng 4 bước: `Client` → `Gateway (JWKS verify + Authz)` → `Service` → `D1`.

### Slide 4 — LIVE DEMO: VSCode Legal IDE & Luồng End-to-End (Trọng tâm)
- **Mục tiêu**: Dẫn dắt phần demo trực tiếp trên **SvelteKit VSCode IDE** nối API thật & DB thật.
- **Nội dung trên slide**:
  - **Happy Path (trên giao diện VSCode IDE)**:
    1. Bấm **"Đăng nhập nhanh & Mở dự thảo mẫu"** → tự động `register` (`Idempotency-Key`) + `login` RS256 + tạo Workspace + mở dự thảo `v1`.
    2. Xem **Explorer** (`DRAFT`/`CORPUS`, import `.txt/.docx`) & cây **OUTLINE** (`Chương I` → `Điều 1` → `Điều 2`, bấm nhảy dòng).
    3. Sửa văn bản và bấm **Lưu (`Ctrl+S`)** → tăng `version: 2`, kiểm tra tab **VERSIONS (2)**.
  - **Negative Cases (nút test trực tiếp trên panel OUTPUT)**:
    - `Test 401` (thiếu JWT) · `Test 404 /internal/*` (chặn route nội bộ) · `Test 409` (trùng `Idempotency-Key` khác payload) → hiện `X-Correlation-Id` & JSON RFC 9457.
- **Gợi ý bố cục**: Chèn screenshot giao diện VSCode IDE ở trung tâm hoặc chia 2 thẻ trái/phải (`Happy Path` xanh, `Negative Cases` đỏ/vàng).

### Slide 5 — Kiểm thử tự động & Đối chiếu OpenAPI Contract
- **Mục tiêu**: Chứng minh chất lượng API & Frontend bằng số liệu kiểm thử thực tế.
- **Nội dung trên slide (Bảng bằng chứng)**:
  - **OpenAPI & AsyncAPI Lint** (`@redocly/cli`, `@asyncapi/cli`): **0 errors, 0 warnings**.
  - **TypeScript & SvelteKit Check** (`tsc --noEmit` + `svelte-check` + `vite build`): **0 errors, 0 warnings**.
  - **Unit & AJV Contract Tests** (`bun test` đối chiếu response thật với `gateway.yaml`): **5/5 backend pass (90 assertions)** + **1/1 frontend pass (4 assertions)**.
  - **Wrangler Multi-Worker E2E** (`./scripts/e2e.sh` trên 3 Workers + 2 D1): **PASS**.
  - **Browser Live UI E2E** (`wrangler dev` `:8788` → `:8080`): **PASS (0 console errors)**.

### Slide 6 — Tiến độ 5 PR / 5 Thành viên & Kế hoạch Tuần 14
- **Mục tiêu**: Minh bạch đóng góp từng thành viên theo 5 PR và lộ trình hoàn thiện AI ở Tuần 14.
- **Nội dung trên slide**:
  - **Bảng 5 PR tuyến tính (Tuần 13)**:
    - **PR #4** (`feat/c1-contracts-workspace`, `@Nostagi`) — Contracts OpenAPI/AsyncAPI & ADRs
    - **PR #5** (`feat/c2-identity-service`, `@someRandomEdu`) — Auth RS256 JWKS, Refresh Rotation, Workspaces
    - **PR #6** (`feat/c3-library-service`, `@NamPE286`) — Corpus/Draft CRUD, `.docx` import, `parser.ts`
    - **PR #7** (`feat/c4-api-gateway`, `@PhuongBui69`) — Gateway CORS, JWKS, Authz, KV Rate Limit, `/internal/*` 404
    - **PR #11** (`feat/c5-frontend-tests-docs`, `@Noone9725`) — SvelteKit VSCode IDE, AJV Contract Tests, Wrangler E2E & Docs
  - **Kế hoạch Tuần 14** (đã ghim sẵn trên `feat/week2-rule-ai-pipeline`):
    - Bật `rule-engine-service` (Tầng 0 chưng cất + `constraint-verifier`), `ai-inference-service` (Gemini Tier 1 + Tier 2), và `analysis-orchestrator` (SSE + chế độ lùi `DEGRADED` khi AI lỗi 503).

---

## 3. Prompt gợi ý để giao cho Agent làm Slide
> "Hãy đọc file `project/docs/WEEK13-SLIDE-BRIEF.md` và tạo bộ 6 slide thuyết trình (16:9, phong cách VSCode Dark Modern `#181818`/`#1F1F1F`/`#0078D4`, không chứa secret) bám sát nội dung, bảng 5 PR, số liệu kiểm thử và kịch bản Live Demo trên SvelteKit VSCode IDE trong brief."
