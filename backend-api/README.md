# LexImpact Backend API (`backend-api`) — Hướng dẫn Cài đặt & Tiếp cận

Dịch vụ Backend cho nền tảng **LexImpact**, xây dựng bằng **Bun · ElysiaJS · Drizzle ORM · PostgreSQL 16 · Redis (fallback RAM)**.
Phiên bản hiện tại: **`1.0.0`** — Xác thực (`/api/v1/auth/*`), Hồ sơ cá nhân (`/api/v1/users/me`), RBAC hệ thống (`/api/v1/admin/users`) và Nhật ký kiểm toán bất biến (`/api/v1/admin/audit-logs`).

> Tài liệu liên quan: [Kiến trúc & Thiết kế Mã nguồn](./ARCHITECTURE.md) · [OpenAPI 3.1 Contract](../docs/api-design/open-api.yaml) · [Database Design](../docs/architecture/database.sql)

---

## 1. Chuẩn bị Tài nguyên & Môi trường

| Thành phần | Bắt buộc? | Ghi chú |
|---|---|---|
| **Bun `>= 1.4`** | Bắt buộc (dev/prod) | Runtime, package manager & test runner (`bun test`). |
| **PostgreSQL `16`** | Bắt buộc khi chạy server | Khi chạy `bun test` không cần Postgres vì dùng **PGlite** (WASM in-memory). |
| **Redis `7`** | Tùy chọn | Khi có `REDIS_URL`, session & rate-limit lưu trên Redis; bỏ trống sẽ fallback sang **RAM in-memory** (`InMemoryTTLStore`). |

---

## 2. Cài đặt & Khởi chạy Local

### Bước 1: Khởi động PostgreSQL 16 (và Redis 7 nếu cần)

```bash
docker run -d --name leximpact-pg \
  -e POSTGRES_USER=leximpact -e POSTGRES_PASSWORD=leximpact -e POSTGRES_DB=leximpact \
  -p 5432:5432 postgres:16-alpine
```

### Bước 2: Cài đặt dependencies & cấu hình `.env`

```bash
cd backend-api
bun install
cp .env.example .env
```

Biến môi trường quan trọng trong `.env`:
- `DATABASE_URL`: mặc định `postgresql://leximpact:leximpact@localhost:5432/leximpact`.
- `REDIS_URL`: bỏ trống (dùng RAM fallback) hoặc đặt `redis://localhost:6379`.
- `SESSION_TTL_SECONDS`: thời hạn phiên tính bằng giây (mặc định `604800` = 7 ngày).
- `BOOTSTRAP_ADMIN_EMAIL`: đặt `admin@leximpact.local` nếu muốn email này tự nhận vai trò `ADMIN` khi đăng ký lần đầu.

### Bước 3: Chạy Migration & Khởi động Server

```bash
bun run db:migrate
bun run dev
```

Các URL chính (`http://localhost:8000`):
- `http://localhost:8000/docs` — Swagger UI từ `docs/api-design/open-api.yaml`
- `http://localhost:8000/api/v1/openapi.json` — OpenAPI 3.1.0 JSON
- `http://localhost:8000/healthz` & `http://localhost:8000/readyz` — Liveness & Readiness probes

---

## 3. Luồng Tiếp cận nhanh bằng `curl` (`1.0.0`)

```bash
# 1. Đăng ký tài khoản (tự cấp PUBLIC_READER; thêm ADMIN nếu trùng BOOTSTRAP_ADMIN_EMAIL)
curl -i -X POST http://localhost:8000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@leximpact.local","password":"Admin!12345","display_name":"Root Admin"}'

# 2. Đăng nhập → lấy `token` trong JSON body (đồng thời đặt cookie HttpOnly `leximpact_session`)
curl -i -X POST http://localhost:8000/api/v1/auth/sessions \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@leximpact.local","password":"Admin!12345"}'

# 3. Gọi API nghiệp vụ (Bearer token hoặc cookie)
curl http://localhost:8000/api/v1/users/me -H "Authorization: Bearer <TOKEN>"
curl http://localhost:8000/api/v1/admin/users -H "Authorization: Bearer <TOKEN>"
curl http://localhost:8000/api/v1/admin/audit-logs -H "Authorization: Bearer <TOKEN>"
```

---

## 4. Kiểm thử Tự động & Postman / Newman

```bash
bun run typecheck        # Kiểm tra kiểu tĩnh TypeScript
bun test                 # Chạy test PGlite + RAM store (không cần Postgres/Docker)
bun run lint:spec        # Kiểm chuẩn OpenAPI bằng Spectral
bun run test:newman      # Chạy Postman collection bằng Newman (khi server đang chạy)
```

Import cả 2 file trong [`postman/`](./postman) vào Postman và chọn Environment **`LexImpact 1.0 (Local)`**:
- [`postman/leximpact-v0.postman_collection.json`](./postman/leximpact-v0.postman_collection.json)
- [`postman/local.postman_environment.json`](./postman/local.postman_environment.json)

---

## 5. Cấu trúc Mã nguồn (`src/` & `drizzle/`)

- **Database bền vững (3 bảng)**: `users` (`email`, `display_name`, `password_hash` Argon2id, `user_status`), `user_roles`, `audit_logs` (kèm trigger chống `UPDATE`/`DELETE`).
- **Redis / RAM (`EphemeralStore`)**: Lưu toàn bộ session token (`session:<token>`), danh sách phiên theo user (`active-sessions:<user_id>`) và rate-limit counters.
