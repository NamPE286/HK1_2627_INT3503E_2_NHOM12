# LexIDE — Demo Runbook & Phương án Dự phòng

Tài liệu tra cứu nhanh khi bảo vệ/demo LexIDE (2 Cloudflare Workers: `lexide-backend` + `lexide-frontend`), gồm: tài khoản demo, phương án dự phòng khi mất mạng / Cloudflare lỗi, phương án dự phòng khi AI lỗi / hết quota, bảng 23 endpoint đối chiếu trực tiếp mã nguồn, và checklist deploy production.

---

## 1. Tài khoản Demo (Local Seed)

Áp dụng seed idempotent (chạy lặp lại nhiều lần không lỗi):

```bash
cd project/backend && bun run db:seed
```

Workspace mẫu: **`Vụ Pháp chế — Demo`** (`33333333-3333-4333-8333-333333333333`), gồm 2 văn bản mẫu tuân thủ SRS §1.2:
- `44444444-4444-4444-8444-444444444444` (`CORPUS`): Trích đoạn ngắn **Luật Giao thông đường bộ số 23/2008/QH12** (ghi rõ nguồn `https://vbpl.vn`).
- `55555555-5555-4555-8555-555555555555` (`DRAFT`): **`[MOCK DEMO] Dự thảo Nghị định xử phạt giao thông (Dữ liệu giả)`** (`doc_number: MOCK-DEMO-001`, không bịa số hiệu văn bản thật).

| Vai trò Workspace | Email | Mật khẩu | Quyền thao tác |
| :--- | :--- | :--- | :--- |
| **`OWNER`** | `demo@lexide.vn` | `Password123!` | Toàn quyền Workspace, thành viên, văn bản & AI Review |
| **`EDITOR`** | `editor@lexide.vn` | `Password123!` | Đọc/tạo/sửa/xóa/nhập văn bản & chạy AI Review; không xóa Workspace / thêm thành viên |
| **`VIEWER`** | `viewer@lexide.vn` | `Password123!` | Chỉ đọc Workspace, văn bản, mục lục, lịch sử phiên bản; mọi ghi văn bản & AI Review → `403 FORBIDDEN` |

---

## 2. Phương án 1 — Mất mạng / Cloudflare Production lỗi

Toàn bộ hệ thống (D1 SQLite, KV RS256 JWKS, Rate Limiter, Frontend Static Assets + `/config.json`) chạy **100% cục bộ bằng Wrangler**, không cần kết nối Cloudflare hay Docker.

### Bước 1: Khởi chạy full stack cục bộ kèm dữ liệu mẫu

```bash
./project/scripts/dev-local.sh --seed
```

- **Frontend Web IDE:** `http://localhost:8788` (tự cấu hình `/config.json` trỏ về `:8080`)
- **Backend REST API:** `http://localhost:8080`
- Nếu cần làm sạch hoàn toàn D1/KV cục bộ và seed lại:
  ```bash
  cd project/backend && bun run db:reset
  ```

### Bước 2: Chạy kiểm thử tự động cục bộ (Smoke & Postman/Newman)

```bash
# 1. Smoke test 2 Workers cục bộ (Auth, RBAC VIEWER 403, CRUD, Outline, Versions, AI Review, Frontend SPA)
./project/scripts/smoke-live.sh http://localhost:8080 http://localhost:8788

# 2. Bộ bằng chứng Newman cục bộ (tự khởi chạy 2 Workers, chạy 60 requests Postman + kiểm tra structured logs)
./project/scripts/run-local-evidence.sh

# Hoặc chạy Newman trực tiếp vào stack dev-local.sh đang chạy:
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
  -e project/postman/lexide-local.postman_environment.json \
  --working-dir project/postman \
  --bail
```

---

## 3. Phương án 2 — AI Provider lỗi / hết quota / timeout

### Hành vi degraded-gracefully (`503 AI_UNAVAILABLE`)

Endpoint `POST /api/v1/documents/:id/ai-review` chạy **stateless 1-call** với timeout cứng **15 giây** (`src/lib/ai-client.ts`). Khi thiếu `AI_API_KEY`/`AI_API_URL`/`AI_MODEL`, hoặc nhà cung cấp AI trả 429/5xx/timeout/JSON lỗi:
1. Backend trả về **HTTP `503`** chuẩn RFC 9457 (`application/problem+json`) kèm `code: "AI_UNAVAILABLE"` và `X-Correlation-Id`.
2. Trên Web IDE (`lexide-frontend`), thông báo lỗi hiển thị rõ ràng mà **không làm mất nội dung đang soạn** và **không tự sửa văn bản**.
3. Toàn bộ chức năng khác (Auth, Workspace, RBAC `VIEWER 403`, CRUD, nhập `.txt`/`.docx`, Outline 4 cấp, lịch sử phiên bản) **hoạt động bình thường 100%**.

Ví dụ phản hồi `503` (có thể demo trực tiếp khi chưa nạp `AI_API_KEY`):

```json
{
  "type": "https://lexide.local/problems/ai-unavailable",
  "title": "Service Unavailable",
  "status": 503,
  "detail": "AI review service is not configured.",
  "instance": "/api/v1/documents/55555555-5555-4555-8555-555555555555/ai-review",
  "correlation_id": "01960a1b-4c2d-7e3f-8a1b-2c3d4e5f6a7b",
  "code": "AI_UNAVAILABLE"
}
```

### Mẫu kết quả `200 OK` (`AiReviewResponse`) đã lưu sẵn

Phản hồi mẫu khớp 100% schema `AiReviewResponse` trong [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml) (đối chiếu văn bản `55555555-...` với `44444444-...`):

```json
{
  "document_id": "55555555-5555-4555-8555-555555555555",
  "version": 1,
  "reference_document_id": "44444444-4444-4444-8444-444444444444",
  "model": "gemini-2.5-flash",
  "summary": "Dự thảo giữ đúng kết cấu Chương/Điều/Khoản/Điểm cơ bản, nhưng cần làm rõ căn cứ dẫn chiếu mức phạt tiền tối đa và rà soát thuật ngữ chung chung tại Điều 2.",
  "issues": [
    {
      "severity": "ERROR",
      "category": "CONFLICT",
      "location": "Điều 1, Khoản 2",
      "line": 6,
      "message": "Quy định mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng nhưng chưa dẫn chiếu căn cứ Luật Xử lý vi phạm hành chính và chưa nêu mức tối đa đối với tổ chức.",
      "suggestion": "Bổ sung căn cứ pháp lý và làm rõ mức phạt tối đa đối với tổ chức (gấp 2 lần mức phạt cá nhân theo Luật Xử lý vi phạm hành chính)."
    },
    {
      "severity": "WARNING",
      "category": "AMBIGUITY",
      "location": "Điều 2, Khoản 1, Điểm a",
      "line": 10,
      "message": "Cụm từ 'đủ tuổi chịu trách nhiệm hành chính theo quy định của pháp luật' mang tính dẫn chiếu mở, có thể gây khó khăn khi tra cứu áp dụng.",
      "suggestion": "Dẫn chiếu cụ thể độ tuổi theo Điều 5 Luật Xử lý vi phạm hành chính (từ đủ 14 tuổi đến dưới 16 tuổi và từ đủ 16 tuổi trở lên)."
    },
    {
      "severity": "INFO",
      "category": "DRAFTING",
      "location": "Điều 1, Khoản 1",
      "line": 5,
      "message": "Văn bản nền đối chiếu (Luật 23/2008/QH12) sử dụng thống nhất cụm từ 'giao thông đường bộ'; nên giữ đồng bộ tiêu đề chương và bổ sung điều khoản giải thích từ ngữ nếu mở rộng phạm vi.",
      "suggestion": "Cân nhắc bổ sung Điều giải thích từ ngữ trước quy định xử phạt chi tiết khi hoàn thiện dự thảo."
    }
  ],
  "reviewed_at": "2026-04-01T08:30:00.000Z"
}
```

---

## 4. Bảng tra nhanh 23 Endpoint (`lexide-backend`)

> **Middleware toàn cục (`src/app.ts`):** `requestId` (`X-Correlation-Id`), `requestLogger` (JSON 1 dòng, không lộ secret), `cors` trên mọi route `*`; `rateLimit` (`300 req / 60s / IP → 429`) trên `/api/*`. Mọi lỗi trả về `application/problem+json` chuẩn RFC 9457 kèm `code` (`UPPER_SNAKE_CASE`); mọi `401` kèm header `WWW-Authenticate: Bearer`.

| # | Method & Path | Controller | Guards & Validator | Status Codes |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `GET /` | `SystemController.root` | — | `200, 429, 500` |
| 2 | `GET /healthz` | `SystemController.healthz` | — | `200, 429, 500` |
| 3 | `GET /ready` | `SystemController.ready` | — (kiểm tra D1 + KV JWKS) | `200, 429, 503` |
| 4 | `GET /.well-known/jwks.json` | `AuthController.getJwks` | — | `200, 429, 500` |
| 5 | `POST /api/v1/auth/register` | `AuthController.register` | `rateLimit`; `validate("json", registerSchema)` + `Idempotency-Key` | `201, 400, 409, 429, 500` |
| 6 | `POST /api/v1/auth/login` | `AuthController.login` | `rateLimit`; `validate("json", loginSchema)` | `200, 400, 401, 429, 500` |
| 7 | `POST /api/v1/auth/refresh` | `AuthController.refresh` | `rateLimit`; `validate("json", refreshSchema)` | `200, 400, 401, 429, 500` |
| 8 | `POST /api/v1/auth/logout` | `AuthController.logout` | `rateLimit`; `validate("json", logoutSchema)` | `204, 400, 429, 500` |
| 9 | `GET /api/v1/auth/me` | `AuthController.me` | `rateLimit`, `requireAuth` | `200, 401, 429, 500` |
| 10 | `GET /api/v1/workspaces` | `WorkspaceController.list` | `rateLimit`, `requireAuth`; `validate("query", listWorkspacesQuerySchema)` | `200, 400, 401, 429, 500` |
| 11 | `POST /api/v1/workspaces` | `WorkspaceController.create` | `rateLimit`, `requireAuth`; `validate("json", createWorkspaceSchema)` | `201, 400, 401, 429, 500` |
| 12 | `GET /api/v1/workspaces/:workspaceId` | `WorkspaceController.get` | `rateLimit`, `requireAuth`; `validateWorkspaceId` (`workspaceIdParamSchema`) | `200, 400, 401, 403, 429, 500` |
| 13 | `DELETE /api/v1/workspaces/:workspaceId` | `WorkspaceController.remove` | `rateLimit`, `requireAuth`, `requireWorkspaceOwner`; `validateWorkspaceId` | `204, 400, 401, 403, 429, 500` |
| 14 | `POST /api/v1/workspaces/:workspaceId/members` | `WorkspaceController.addMember` | `rateLimit`, `requireAuth`, `requireWorkspaceOwner`; `validateWorkspaceId`, `validate("json", addMemberSchema)` | `201, 400, 401, 403, 404, 429, 500` |
| 15 | `GET /api/v1/documents` | `DocumentController.list` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`; `validate("query", listDocumentsQuerySchema)` | `200, 400, 401, 403, 429, 500` |
| 16 | `POST /api/v1/documents` | `DocumentController.create` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`, `requireWorkspaceWrite`; `validate("json", createDocumentSchema)` + `Idempotency-Key` | `201, 400, 401, 403, 409, 429, 500` |
| 17 | `POST /api/v1/documents/import` | `DocumentController.importFile` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`, `requireWorkspaceWrite`; `multipart/form-data` + `importFieldsSchema` (`.txt`/`.docx`, ≤ 5 MB) | `201, 400, 401, 403, 413, 415, 429, 500` |
| 18 | `GET /api/v1/documents/:id` | `DocumentController.get` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`; `validate("param", documentIdParamSchema)` | `200, 400, 401, 403, 404, 429, 500` |
| 19 | `PUT /api/v1/documents/:id` | `DocumentController.update` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`, `requireWorkspaceWrite`; `validate("param", documentIdParamSchema)`, `validate("json", updateDocumentSchema)` | `200, 400, 401, 403, 404, 429, 500` |
| 20 | `DELETE /api/v1/documents/:id` | `DocumentController.remove` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`, `requireWorkspaceWrite`; `validate("param", documentIdParamSchema)` | `200, 400, 401, 403, 404, 429, 500` |
| 21 | `GET /api/v1/documents/:id/versions` | `DocumentController.listVersions` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`; `validate("param", documentIdParamSchema)` | `200, 400, 401, 403, 404, 429, 500` |
| 22 | `GET /api/v1/documents/:id/outline` | `DocumentController.getOutline` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`; `validate("param", documentIdParamSchema)`, `validate("query", documentVersionQuerySchema.partial())` | `200, 400, 401, 403, 404, 429, 500` |
| 23 | `POST /api/v1/documents/:id/ai-review` | `DocumentController.aiReview` | `rateLimit`, `requireAuth`, `requireWorkspaceAccess`, `requireWorkspaceWrite`; `validate("param", documentIdParamSchema)`, optional JSON + `aiReviewSchema` (≤ 30k chars) | `200, 400, 401, 403, 404, 422, 429, 500, 503` |

---

## 5. Checklist Deploy Production & Cấu hình Secrets

> **Nguyên tắc bảo mật:** Không bao giờ đưa `AI_API_KEY` vào mã nguồn, git, hay `wrangler.jsonc`. Luôn nạp qua Cloudflare Secrets (`wrangler secret put`).

### 1. Kiểm tra đăng nhập Cloudflare & dry-run trước khi deploy

```bash
npx wrangler whoami
(cd project/backend && bun x wrangler deploy --dry-run)
(cd project/frontend && bun run build && bun x wrangler deploy --dry-run)
```

### 2. Nạp AI secrets / cấu hình cho `lexide-backend`

```bash
cd project/backend

# Bắt buộc (secret — nhập giá trị khi Wrangler hỏi):
npx wrangler secret put AI_API_KEY --config wrangler.jsonc

# Cấu hình endpoint OpenAI-compatible & tên model (secret hoặc vars trong Cloudflare Dashboard):
npx wrangler secret put AI_API_URL --config wrangler.jsonc
# Ví dụ: https://generativelanguage.googleapis.com/v1beta/openai/chat/completions

npx wrangler secret put AI_MODEL --config wrangler.jsonc
# Ví dụ: gemini-2.5-flash
```

### 3. Áp dụng D1 migrations & Deploy 2 Workers

```bash
# Backend: remote D1 migration + deploy lexide-backend
cd project/backend
bun run db:migrate:remote
./scripts/deploy-backend.sh

# Frontend: build SvelteKit SPA + deploy lexide-frontend
cd ../frontend
./scripts/deploy-frontend.sh
```

### 4. Kiểm chứng sau deploy (Smoke Live + Prod Newman)

```bash
# Live smoke tests (Backend + VIEWER 403 + ai-review + Frontend SPA)
./project/scripts/smoke-live.sh \
  https://lexide-backend.nampe.workers.dev \
  https://lexide-frontend.nampe.workers.dev

# Bộ Postman/Newman trên Production (yêu cầu 0 lỗi)
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
  -e project/postman/lexide-prod.postman_environment.json \
  --working-dir project/postman \
  --bail
```

---

## 6. Minh chứng kiểm thử toàn bộ 23 Route (macOS Terminal)

Các ảnh chụp màn hình dưới đây được thực thi trực tiếp trên **macOS Terminal (`Terminal.app`)** đối với toàn bộ codebase (Backend Worker, Frontend Worker, OpenAPI 3.1 contract, bộ 60 requests Postman/Newman bao phủ đủ 23/23 route, kiểm tra structured logs, và Backend Worker E2E):

### 1. Typecheck, Unit/Integration Tests, OpenAPI Lint & Frontend Build

- **Backend Typecheck (`tsc --noEmit`):** `0 errors`
- **Backend Unit & Integration (`bun test`):** **`54 pass / 0 fail`** (`1160 expect()` calls across 10 files)
- **OpenAPI 3.1 Contract Lint (Redocly CLI):** `openapi.yaml: validated` (`0 errors`)
- **Frontend Typecheck (`svelte-check` + Worker `tsc`):** `0 errors and 0 warnings`
- **Frontend Unit & Worker (`bun run test`):** **`23 pass / 0 fail`** (`214 expect()` calls across 4 files)
- **Frontend Production Build (`vite build` + `@sveltejs/adapter-static`):** `✔ done`

![Minh chứng Typecheck, Unit/Integration Tests và OpenAPI Lint trên macOS Terminal](./evidence/terminal-unit-and-contract-tests.png)

### 2. Bộ Postman/Newman toàn bộ 23 Route, Log Audit & Backend Worker E2E

- **Newman (`./project/scripts/run-local-evidence.sh`):** **`60` requests / `158` assertions / `0` failed** (`120` test-scripts, `61` prerequest-scripts, `average response time: 5ms`)
- **Structured Log Audit (`audit-newman-logs.mjs`):**
  - `Problem Details coverage: 23/23 backend errors`
  - `Bearer challenge coverage: 4/4 backend 401 responses`
  - `Request log coverage: 59/59 backend requests; 1 frontend requests excluded`
  - `Application logs contain no credentials from the Newman fixtures`
- **Backend Worker E2E (`cd project/backend && bun run e2e`):** `Ready {"db":"ok","jwks":"ok"}`, `AI Review: 503 AI_UNAVAILABLE`, `Seeded viewer@lexide.vn: read 200 + write 403 verified` → **`ALL BACKEND WORKER E2E CHECKS PASSED!`**

![Minh chứng Newman 60 requests toàn bộ 23 Route và Backend Worker E2E trên macOS Terminal](./evidence/terminal-all-routes-newman-e2e.png)
