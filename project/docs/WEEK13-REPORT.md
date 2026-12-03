# BÁO CÁO TIẾN ĐỘ TUẦN 13 — TRIỂN KHAI API CỐT LÕI (IMPLEMENTATION REVIEW)

> **Lưu ý lịch sử:** Đây là báo cáo lưu trữ tại mốc **Tuần 13** (trước khi hợp nhất về kiến trúc 2 Workers MVC). Từ **Tuần 14**, hệ thống vận hành theo kiến trúc hợp nhất `lexide-backend` + `lexide-frontend` và phạm vi MVP tinh gọn (AI 1 lời gọi đơn) được mô tả tại [`SRS.md`](./SRS.md), [`DESIGN-DECISIONS.md`](./DESIGN-DECISIONS.md) và [`LIMITATIONS.md`](./LIMITATIONS.md).

- **Môn học**: Kiến trúc Hướng dịch vụ (INT3503E_2) — **Nhóm 12**
- **Dự án**: **LexIDE SOA Linter** (Hệ thống Quản lý & Kiểm lỗi Văn bản Quy phạm Pháp luật theo Kiến trúc Hướng dịch vụ)
- **Mức độ hoàn thành MVP**: **~50–55% MVP** (hoàn thiện toàn bộ hạ tầng SOA cốt lõi, xác thực RS256 JWKS, quản lý workspace, kho văn bản luật + tách cấu trúc Chương/Điều/Khoản, và giao diện SvelteKit VSCode IDE chạy end-to-end trên Cloudflare Workers + D1; phần `rule-engine-service` Tầng 0 chưng cất, `analysis-orchestrator` và `ai-inference-service` được ghim chung tại `feat/week2-rule-ai-pipeline` cho Tuần 14)
- **Live URLs (tách biệt hoàn toàn khỏi `INT3011E_6`)**:
  - Frontend Worker: `https://lexide-soa-frontend.nampe.workers.dev`
  - Backend API Gateway: `https://lexide-soa-gateway.nampe.workers.dev`

---

## 1. Tiếp thu góp ý từ Tuần 12 & Điều chỉnh kiến trúc

| Nhận xét / Yêu cầu từ Tuần 12 | Nội dung đã sửa & áp dụng | Tác động tới scope & phân công |
|---|---|---|
| Chuyển từ monolith sang **SOA thực thụ**, tách rõ `backend/` và `frontend/` | Tách `project/backend/` (3 Workers cốt lõi Tuần 13: `gateway`, `identity-service`, `library-service`) và `project/frontend/` (SvelteKit 2 + Svelte 5 + `@sveltejs/adapter-static` trên Workers Static Assets + `/config.json`). Chỉ `lexide-soa-gateway` mở public; `identity` và `library` đặt `workers_dev: false`, giao tiếp qua Service Bindings & Queues. | Chia 5 nhánh tuyến tính cho 5 thành viên (PR **#4**, **#5**, **#6**, **#7**, **#11**); ghim `rule-engine-service` (chưng cất), `analysis-orchestrator` và `ai-inference-service` sang Tuần 14 (`feat/week2-rule-ai-pipeline`). |
| **Contract-First** & không lộ API nội bộ | Thiết kế OpenAPI 3.1 riêng cho từng service (`gateway-service`, `identity-service`, `library-service`), tự động `join/bundle` ra `gateway.yaml` (loại bỏ toàn bộ `/internal/v1/*`), kèm `asyncapi.yaml`. | Chuẩn hóa schema lỗi **RFC 9457** (`application/problem+json`), `X-Correlation-Id`, `X-Workspace-Id`, `Idempotency-Key`. |
| **Cô lập tài nguyên** (không dùng chung DB/Worker với `INT3011E_6`) | Cấp phát mới hoàn toàn prefix `lexide-soa-*`: 2 D1 Tuần 13 (`lexide-soa-identity-db`, `lexide-soa-library-db`), 2 KV (`lexide-soa-gateway-kv`, `lexide-soa-identity-kv`), và Queues/DLQ riêng. | Kiểm chứng `grep` 0 tham chiếu tới `int3011e-*` hoặc `soanluat-*`. |

---

## 2. Triển khai Backend, Frontend IDE, Database & Luồng nghiệp vụ End-to-End

- **Tổ chức mã nguồn theo ranh giới dịch vụ (Database-per-Service)**:
  - `lexide-soa-identity` (`D1: lexide-soa-identity-db`, `KV: lexide-soa-identity-kv`): đăng ký (`Idempotency-Key`), đăng nhập, phát hành JWT RS256 + JWKS, xoay vòng refresh token (phát hiện reuse), quản lý workspace & thành viên, bảng `outbox_events` phát `workspace.created|deleted`.
  - `lexide-soa-library` (`D1: lexide-soa-library-db`): CRUD văn bản nền (`CORPUS`) và dự thảo (`DRAFT`), tăng version tự động (`v1 -> v2`), nhập `.txt/.docx` (`docx.ts` + `parser.ts` tách Chương/Điều/Khoản trả về `outline`), bảng `outbox_events` phát `document.created|updated|deleted`.
  - `lexide-soa-gateway` (`KV: lexide-soa-gateway-kv`): định tuyến qua Service Bindings (`IDENTITY`, `LIBRARY`), xác thực JWT qua JWKS cache, kiểm tra quyền workspace, rate limit theo IP, CORS, gắn `X-Correlation-Id`, chặn `/internal/*` (`404`).
  - `lexide-soa-frontend` (`SvelteKit 2 + Svelte 5 + Workers Static Assets`): giao diện **VSCode Dark Modern** gồm Title Bar (Gateway URL, Workspace switcher), Activity Bar, Primary Side Bar (Explorer `DRAFT`/`CORPUS` + import `.txt/.docx` + cây `OUTLINE` bấm nhảy dòng, Search, Versions, Identity/JWKS), Tabbed Line-Numbered Editor (`Ctrl+S`), Bottom Panel (`OUTPUT (API LOG)` với `X-Correlation-Id`, RFC 9457 `ProblemDetails` JSON, nút test `401` / `404 /internal/*` / `409`, `VERSIONS`, `PROBLEMS`), và Status Bar.
- **Validation & Xử lý lỗi**: kiểm soát đầu vào chặt chẽ, trả đúng HTTP status (`200`, `201`, `204`, `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, `503`) với `application/problem+json` theo RFC 9457.

---

## 3. Xác thực & Phân quyền

- **Lựa chọn**: **RS256 JWT + JWKS (`/.well-known/jwks.json`) + Refresh Token Rotation (trong body)**.
  - *Lý do*: Trong kiến trúc SOA, `gateway` xác thực token **stateless** bằng public key cache từ JWKS mà không cần gọi `identity-service` ở mỗi request, giảm độ trễ và tránh điểm nghẽn; refresh token lưu hash trong `identity_db` và thu hồi cả family nếu phát hiện dùng lại.
- **Bảo vệ tài nguyên**: Mọi API `/api/v1/documents/*` đều bắt buộc Bearer JWT hợp lệ (`401` nếu thiếu/sai) và kiểm tra tư cách thành viên `X-Workspace-Id` qua `/internal/v1/workspaces/{id}/authorize` (`403` nếu không phải thành viên).
- **Bảo mật Git**: Không commit `.env`, `.dev.vars`, `.svelte-kit/`, `build/` hay API key; dùng `.env.example` và `wrangler secret put`. Kiểm tra `git grep` xác nhận **0 secret** trong toàn bộ lịch sử commit.

---

## 4. Kiểm thử, Đối chiếu Hợp đồng & Kịch bản Demo

| Hạng mục kiểm tra | Công cụ / Lệnh | Kết quả thực tế |
|---|---|---|
| **Contract Lint (OpenAPI 3.1 & AsyncAPI 3.0)** | `bun run contracts:lint` (`@redocly/cli`, `@asyncapi/cli`) | **0 errors, 0 warnings** cho 4 file OpenAPI + `asyncapi.yaml` |
| **TypeScript & SvelteKit Check** | `tsc --noEmit` (3 backend Workers + `frontend/worker`) + `svelte-check` + `bun run build` | **PASS (0 errors, 0 warnings)** |
| **Unit & AJV Contract Tests** | `bun test services/ tests/` (đối chiếu response thật với `gateway.yaml`) + `frontend` `bun test` | **5/5 backend pass (90 assertions)** + **1/1 frontend pass (4 assertions)** |
| **End-to-End trên Wrangler Multi-Worker** | `./scripts/e2e.sh` (2 D1 + 3 Workers thật) | **PASS**: `/ready` OK → đăng ký (`Idempotency-Key` + replay + 409) → login + refresh rotation → workspace → upload `CORPUS` & `DRAFT` + v2 + `outline` → `401` & `404 /internal/*` |
| **Browser Live UI Verification** | Trình duyệt thật trên `wrangler dev` (`:8788` → Gateway `:8080`) | **PASS (0 console errors)**: Quick Login → `v1 -> v2` → Outline tree → RFC 9457 `404 /internal/*` trên `OUTPUT` panel |

**Kịch bản Demo trực tiếp trên VSCode IDE UI (Happy Path + Negative Cases)**:
1. Bấm **"Đăng nhập nhanh & Mở dự thảo mẫu"** → tự động đăng ký (`Idempotency-Key`), đăng nhập RS256, tạo Workspace, mở dự thảo mẫu `v1` trên Editor.
2. Quan sát **Explorer** (`DRAFT`/`CORPUS`) và cây **OUTLINE** (`Chương I` → `Điều 1` → `Điều 2`), bấm vào một mục để nhảy tới dòng tương ứng.
3. Sửa nội dung và bấm **Lưu (`Ctrl+S`)** → tăng lên `version: 2`, kiểm tra tab **VERSIONS (2)**.
4. Bấm các nút **Test 401**, **Test 404 /internal/***, **Test 409** trên panel **OUTPUT (API LOG)** để xem trực tiếp `X-Correlation-Id` và JSON RFC 9457 `ProblemDetails`.

---

## 5. Tiến độ Backlog, Phân công 5 thành viên (5 PR) & Kế hoạch Tuần 14

| PR | Nhánh (tuyến tính off `main`) | Assignee (GitHub) | Phạm vi phụ trách | Commit hashes |
|---|---|---|---|---|
| **#4** | `feat/c1-contracts-workspace` | `@Nostagi` (Nguyễn Sơn) | OpenAPI 3.1 (`gateway`, `identity`, `library`, `gateway.yaml`), AsyncAPI 3.0, ADRs *(dọn legacy `c83369b` đã lên `main` trước để PR #4 chỉ có phần thêm `+5043 / -0`)* | `40d952d`, `83d1d32` |
| **#5** | `feat/c2-identity-service` | `@someRandomEdu` | `identity-service` (D1, RS256 JWKS, refresh rotation, workspace, outbox) | `87f10e8`, `398bbd7` |
| **#6** | `feat/c3-library-service` | `@NamPE286` (Bùi Hùng Nam) | `library-service` (D1, `.txt/.docx` import, `parser.ts`, versioned CRUD, outbox) | `7689d14`, `4472956` |
| **#7** | `feat/c4-api-gateway` | `@PhuongBui69` (BuiHaiPhuong) | `gateway` (CORS, stateless RS256 JWKS, workspace authz, KV rate limit, `/internal/*` 404) | `369c5a3`, `e4e6fb6` |
| **#11** | `feat/c5-frontend-tests-docs` | `@Noone9725` (NgoAnhTu) | SvelteKit VSCode IDE (`frontend/`), AJV `contract.test.ts`, 3-Worker Wrangler scripts & E2E, báo cáo & slide brief | `3ad800e`, `7950646`, `319f174`, `5f8966f`, + docs |

- **Việc chưa xong & Kế hoạch Tuần 14** (đã chuẩn bị sẵn trên nhánh ghim `feat/week2-rule-ai-pipeline`):
  - Tích hợp `rule-engine-service` (Tầng 0 quy tắc chưng cất, gom ngưỡng xuyên Điều + `constraint-verifier.ts` cho nhãn `PROVED | REFUTED | UNVERIFIABLE`).
  - Tích hợp `ai-inference-service` (Tầng 1 `gemini-decision-1` + Tầng 2 `gemini-3.5-flash-lite`, cache nhóm sạch, quota theo workspace, circuit breaker).
  - Kích hoạt `analysis-orchestrator` (`/api/v1/lint`, khử trùng ngữ nghĩa, SSE `/events`, chế độ lùi `DEGRADED` khi AI lỗi 503).
- **Vấn đề cần hỗ trợ**: Xin giảng viên góp ý về ranh giới 3 service cốt lõi Tuần 13 và phương án demo chế độ `DEGRADED` khi dịch vụ AI gặp sự cố ở Tuần 14.
