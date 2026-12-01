# HK1_2627_INT3503E_2_NHOM12 — LexImpact

Nền tảng quản lý, tra cứu và soạn thảo tài liệu pháp luật theo cấu trúc **Phần / Chương / Mục / Điều / Khoản / Điểm**, theo dõi hiệu lực theo thời gian, đồ thị quan hệ pháp lý và phân tích tác động dự thảo.

---

## 1. Cấu trúc Repository


| Thư mục                                 | Nội dung                                                                                                             | Tài liệu khởi đầu                             |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [`backend-api/`](./backend-api/README.md) | Dịch vụ Backend chính (Bun · ElysiaJS · Better Auth · Drizzle · PostgreSQL 16 · Redis/RAM)                    | [`backend-api/README.md`](./backend-api/README.md) |
| [`frontend/`](./frontend)                 | Giao diện Web SPA (React · Vite · TypeScript)                                                                      | —                                                 |
| [`docs/`](./docs/README.md)               | Trung tâm tài liệu SRS, lộ trình `v0 → v6`, OpenAPI 3.1, Database ERD/SQL, Tech Stack, AI Rules & Release Notes | [`docs/README.md`](./docs/README.md)               |

---

## 2. Trạng thái Triển khai Hiện tại

Hệ thống phát triển theo mô hình gia tăng (**additive**) qua 7 cột mốc `v0 → v6` ([chi tiết lộ trình](./docs/api-design/versioning.md)):

- **`v0` (Đã triển khai — `0.1.0`)**: Xác thực (Better Auth + Argon2id), lưu session/token/rate-limit trên **Redis (fallback RAM)**, RBAC hệ thống (`PUBLIC_READER`, `LEGAL_PROFESSIONAL`, `CURATOR`, `ADMIN`), quản trị tài khoản (`/admin/users`) và nhật ký kiểm toán bất biến (`/admin/audit-logs`). Xem [`docs/release-notes/v0.md`](./docs/release-notes/v0.md).
- **`v1` (Đã thiết kế xong Contract & Schema)**: Public Legal Repository (`Profile`, `ExternalSource`, `LegalDocument`, `DocumentArtifact` bất biến). Xem [`open-api.yaml`](./docs/api-design/open-api.yaml) và [`database.sql`](./docs/architecture/database.sql).
- **`v2 → v6` (Kế hoạch tiếp theo)**: Bóc tách `Provision` & hiệu lực `as_of` (`v2`) → `LegalRelation` (`v3`) → `Workspace` & `Collection` (`v4`) → `Draft` & Review (`v5`) → `ProposedChange`, `ImpactAnalysis` & AI Human-in-the-Loop (`v6`).

---

## 3. Yêu cầu Môi trường & Chạy nhanh (`v0`)

### Yêu cầu chuẩn bị

- **Bun `>= 1.4`** (runtime, package manager & test runner)
- **PostgreSQL `16`** (cài trực tiếp hoặc chạy qua Docker)
- **Redis `7`** *(tùy chọn — nếu chưa bật, API tự động fallback sang RAM in-memory cho session & rate limit)*

### Cài đặt & Khởi chạy Backend API

```bash
# 1. Bật PostgreSQL 16 (ví dụ bằng Docker)
docker run -d --name leximpact-pg \
  -e POSTGRES_USER=leximpact -e POSTGRES_PASSWORD=leximpact -e POSTGRES_DB=leximpact \
  -p 5432:5432 postgres:16-alpine

# 2. Cài đặt dependency & cấu hình biến môi trường
cd backend-api
bun install
cp .env.example .env
# Sửa BETTER_AUTH_SECRET (>= 32 ký tự) và đặt BOOTSTRAP_ADMIN_EMAIL=admin@leximpact.local

# 3. Chạy migration & khởi động server
bun run db:migrate
bun run dev
# API: http://localhost:8000 | Swagger UI: http://localhost:8000/docs | Auth docs: http://localhost:8000/api/auth/reference
```

### Chạy kiểm thử tự động (không cần Postgres/Docker nhờ PGlite WASM)

```bash
cd backend-api
bun run typecheck
bun test
```
