# Kiến trúc & Thiết kế Mã nguồn — LexImpact Backend API (`backend-api`)

Tài liệu này mô tả kiến trúc hệ thống, quy ước tổ chức mã nguồn, các bất biến bảo mật/dữ liệu và checklist mở rộng của **`backend-api`** (hiện tại: **`1.0.0`**) nhằm làm chuẩn tham chiếu cho các lần cập nhật tiếp theo (`1.1.0+`).

> Tài liệu liên quan: [Hướng dẫn Cài đặt & Chạy Local](./README.md) · [OpenAPI 3.1 Contract](../docs/api-design/open-api.yaml) · [Database Design](../docs/architecture/database.md) · [AI Rules](../docs/ai-rules/00-workflow.md)

---

## 1. Tổng quan Kiến trúc & Dependency Injection

`backend-api` chạy trên **Bun + ElysiaJS**, sử dụng **Drizzle ORM** cho dữ liệu bền vững trên **PostgreSQL 16** và lớp trừu tượng **`EphemeralStore`** cho dữ liệu ngắn hạn (session, rate-limit) trên **Redis 7** hoặc **RAM in-memory fallback**.

```mermaid
flowchart LR
  Client["Client / Swagger UI / Postman"] --> App["createApp(deps)\nElysiaJS (src/app.ts)"]
  subgraph Pipeline["Global Lifecycle Hooks"]
    App --> Req["onRequest\nX-Request-Id · nosniff · 415 check"]
    Req --> Parse["onParse\nmerge-patch+json"]
    Parse --> Routes["Feature Routes\n/api/v1/* · /healthz · /readyz · /docs"]
    Routes --> Err["onError\nRFC 9457 problem+json"]
    Routes --> Log["onAfterResponse\nStructured JSON log"]
  end
  Routes --> Auth["Auth Guards\nrequireUser / requireRole"]
  Routes --> Services["Feature Services\nBusiness Logic & Transactions"]
  Auth --> Store["EphemeralStore\nRedisTTLStore / InMemoryTTLStore"]
  Services --> Store
  Services --> DB["Drizzle ORM\nPostgreSQL 16 / PGlite (test)"]
```

### Nguyên tắc tiêm phụ thuộc (`src/deps.ts`)

Mọi phụ thuộc hạ tầng được gom vào interface `AppDeps` (`db`, `config`, `ephemeralStore`) và truyền vào `createApp(deps)`:
- **Runtime thật (`src/index.ts`)**: đọc cấu hình qua `loadConfig()` (`src/config.ts`), tạo pool PostgreSQL qua `createPgDb()` (`src/db/client.ts`), tạo `createEphemeralStore(config.REDIS_URL)` (`src/cache/ephemeral-store.ts`), gắn graceful shutdown (`SIGINT`/`SIGTERM`).
- **Môi trường kiểm thử (`test/helpers.ts`)**: `makeTestApp(envOverrides)` tạo database **PGlite** (PostgreSQL WASM in-memory) chạy trực tiếp SQL từ `drizzle/` cùng `InMemoryTTLStore` mới hoàn toàn cho mỗi test case — không cần Docker/Postgres thật khi chạy `bun test`.

---

## 2. Cấu trúc Thư mục & Phân tầng Mã nguồn

```text
backend-api/
├── drizzle/                      # SQL migration & Drizzle snapshot (0000_init.sql, meta/)
├── postman/                      # Postman collection & local environment đồng bộ OpenAPI
├── scripts/
│   └── run-newman.ts             # Runner tự phát hiện server :8000 hoặc bật ephemeral app
├── src/
│   ├── index.ts                  # Entrypoint production/dev (listen + graceful shutdown)
│   ├── app.ts                    # Application factory, CORS, global hooks & mount routes
│   ├── config.ts                 # Validate biến môi trường bằng Zod (EnvSchema)
│   ├── deps.ts                   # Interface AppDeps cho DI
│   ├── openapi.ts                # Phục vụ /api/v1/openapi.json & /docs (Swagger UI)
│   ├── auth/
│   │   ├── session.ts            # Argon2id, tạo/đọc/thu hồi session, cookie, rate-limit
│   │   └── require-user.ts       # Elysia plugins: requireUser & requireRole (RBAC)
│   ├── cache/
│   │   └── ephemeral-store.ts    # Interface EphemeralStore, RedisTTLStore, InMemoryTTLStore
│   ├── db/
│   │   ├── client.ts             # createPgDb() & kiểu Db dùng chung
│   │   ├── migrate.ts            # ensureDatabaseExists() + applyMigrations()
│   │   ├── reset.ts              # Reset schema dev/test (chặn NODE_ENV=production)
│   │   └── schema/               # Định nghĩa bảng Drizzle (auth.ts, audit-logs.ts, index.ts)
│   ├── lib/
│   │   ├── audit.ts              # recordAuditLog() ghi bảng audit_logs bất biến
│   │   ├── enum.ts               # Helper enumString() tránh lỗi default của Elysia
│   │   ├── logger.ts             # Structured JSON logger
│   │   ├── pagination.ts         # PageQuery, buildPagination, linkHeader, parseSort, parseFields, pick
│   │   ├── problem.ts            # ProblemError & problemResponse() chuẩn RFC 9457
│   │   └── request-context.ts    # WeakMap<Request, RequestMeta> (id, start, ipAddress, userAgent)
│   └── modules/
│       ├── health/               # GET /healthz, GET /readyz
│       ├── auth/                 # /api/v1/auth/* (register, sessions, sessions/current)
│       ├── users/                # /api/v1/users/me
│       ├── admin-users/          # /api/v1/admin/users, /api/v1/admin/users/:user_id
│       └── audit-logs/           # /api/v1/admin/audit-logs, /api/v1/admin/audit-logs/:log_id
└── test/
    ├── setup.ts                  # Preload đặt NODE_ENV=test
    ├── helpers.ts                # makeTestApp() (PGlite + RAM store) & helpers
    ├── auth.test.ts              # Test xác thực, phiên, cookie/bearer, rate-limit
    ├── users-rbac-audit.test.ts  # Test /users/me, RBAC admin, last-admin, trigger audit_logs
    ├── platform.test.ts          # Test /healthz, /readyz, /docs, 404/415 RFC 9457
    └── contract.test.ts          # CI parity: OpenAPI ↔ Routes ↔ Schemas ↔ Postman ↔ DB
```

### Quy ước 3 tệp cho mỗi Feature Module (`src/modules/<feature>/`)

Mỗi module nghiệp vụ tách rõ 3 trách nhiệm:
1. **`schemas.ts`**:
   - Định nghĩa TypeBox schema (`t.Object(..., { additionalProperties: false })`) cho request body và query params.
   - Chứa DTO mapper thuần (ví dụ `toUserDto`) chuyển row DB sang JSON snake_case theo đúng OpenAPI, và whitelist field cho sparse fieldset (`USER_FIELDS`) / sort (`USER_SORTABLE`).
2. **`service.ts`**:
   - Factory function nhận `(db, ...)` (ví dụ `adminUsersService(db, ephemeralStore)`).
   - Chứa toàn bộ business logic, transaction Drizzle, kiểm tra bất biến nghiệp vụ và ghi `recordAuditLog`.
   - Khi có lỗi nghiệp vụ, **chỉ throw `ProblemError`** — tuyệt đối không tạo `Response` HTTP hay đọc/ghi HTTP headers trực tiếp.
3. **`routes.ts`**:
   - Factory function nhận `AppDeps`, trả về `new Elysia({ prefix: "...", tags: ["..."] })`.
   - Gắn auth guard (`requireUser` hoặc `requireRole`), khai báo schema validation `{ params, query, body }`, gọi service, áp dụng `parseFields`/`pick`/`linkHeader` và thiết lập HTTP status + headers (`Set-Cookie`, `Link`, `Cache-Control`).

---

## 3. Vòng đời Request & Xử lý Lỗi toàn cục (`src/app.ts`)

1. **Khởi tạo Elysia**: `new Elysia({ normalize: false })` — tắt auto-normalize path để kiểm soát chính xác URL khớp OpenAPI; các route gốc trong group có `prefix` khai báo path `""` (không dùng `"/"`) để không sinh trailing slash.
2. **CORS**: cho phép `config.CORS_ORIGINS` với `credentials: true`, expose các header `ETag`, `Location`, `Link`, `X-Request-Id`, `Retry-After`.
3. **`onRequest`**:
   - Khởi tạo `RequestMeta` qua `initRequestMeta(request)` lưu trong `WeakMap<Request, RequestMeta>` (`src/lib/request-context.ts`): tái sử dụng `X-Request-Id` từ client (nếu hợp lệ `<= 64` ký tự) hoặc sinh UUID mới; trích xuất `ipAddress` hợp lệ cho kiểu `inet` PostgreSQL từ `X-Forwarded-For` / `X-Real-IP`.
   - Gắn header `X-Request-Id` và `X-Content-Type-Options: nosniff`.
   - Với mọi `POST`/`PUT`/`PATCH` có body tới `/api/v1/*`, kiểm tra `Content-Type` phải khớp `/^application\/(merge-patch\+)?json\b/i`; nếu không, trả ngay `415 UNSUPPORTED_MEDIA_TYPE`.
4. **`onParse`**:
   - Bổ sung parser cho `application/merge-patch+json` (RFC 7396). JSON sai cú pháp ném `400 MALFORMED_REQUEST`.
5. **`onError` (chuẩn RFC 9457 — `src/lib/problem.ts`)**:
   - `ProblemError` → giữ nguyên status, `code`, `detail`, `errors`, `headers`.
   - `VALIDATION` → nếu lỗi ở `query`/`params` (hoặc method không có body) map sang `400 INVALID_QUERY_PARAMETER`; nếu lỗi ở `body` map sang `422 VALIDATION_ERROR`.
   - `PARSE` → `400 MALFORMED_REQUEST`.
   - `NOT_FOUND` → `404 RESOURCE_NOT_FOUND`.
   - Lỗi không lường trước → log mức `error` kèm stack + `request_id`, trả `500 INTERNAL_ERROR` (không rò rỉ stack trace).
   - Tất cả trả `Content-Type: application/problem+json` với các trường: `type`, `title`, `status`, `detail`, `instance`, `code`, `request_id`, và tùy chọn `errors[]`.
6. **`onAfterResponse`**:
   - Ghi structured JSON log (`request_id`, `method`, `path`, `status`, `duration_ms`); tự nâng mức lên `warn` khi `duration_ms > 500`.

---

## 4. Kiến trúc Xác thực, Phiên & RBAC

### 4.1. Phân tách dữ liệu bền vững vs. dữ liệu ngắn hạn

| Kho lưu trữ | Dữ liệu lưu | Quy tắc bắt buộc |
|---|---|---|
| **PostgreSQL 16** | `users`, `user_roles`, `audit_logs` | **Không bao giờ** tạo bảng `account`, `session`, `verification` hay cột lưu token/refresh token. |
| **Redis 7 / RAM (`EphemeralStore`)** | `session:<token>`, `active-sessions:<user_id>`, `rate-limit:<scope>:<ip>` | Toàn bộ vòng đời phiên & bộ đếm giới hạn tốc độ quản lý bằng TTL. |

- **`RedisTTLStore`** (`src/cache/ephemeral-store.ts`): dùng `ioredis` với `keyPrefix = "leximpact:"`. Thao tác `increment(key, ttl)` chạy Lua script atomic (`INCR` + `EXPIRE` khi `count == 1`).
- **`InMemoryTTLStore`**: fallback tự động khi không cấu hình `REDIS_URL` (và mặc định trong `bun test`). Mọi method viết dạng arrow function để an toàn khi tách tham chiếu hàm khỏi instance.

### 4.2. Cơ chế Phiên, Mật khẩu & Rate Limit (`src/auth/session.ts`)

- **Hash mật khẩu**: Argon2id qua `Bun.password` (`memoryCost: 65536` = 64 MiB, `timeCost: 3`) lưu tại `users.password_hash`.
- **Sinh token phiên**: 32 byte ngẫu nhiên (`crypto.getRandomValues`) mã hóa `base64url`, lưu `SessionRecord` (`userId`, `createdAt`, `expiresAt`) vào `session:<token>` với TTL `SESSION_TTL_SECONDS` (mặc định 7 ngày) và đồng bộ danh sách token đang sống vào `active-sessions:<user_id>`.
- **Trích xuất token (`extractSessionToken`)**:
  - Nếu request có header `Authorization`, **chỉ chấp nhận** `Bearer <token>` — tuyệt đối không fallback sang Cookie (tránh nhầm lẫn ngữ cảnh xác thực).
  - Chỉ đọc cookie `leximpact_session` khi không có header `Authorization`.
- **Cookie phiên**: `HttpOnly; SameSite=Lax; Path=/; Max-Age=<ttl>` (tự thêm `Secure` khi `NODE_ENV=production`).
- **Rate limiting**:
  - `POST /api/v1/auth/register`: `rate-limit:register:<ip>`, tối đa `5` req / `60s`.
  - `POST /api/v1/auth/sessions`: `rate-limit:login:<ip>`, tối đa `10` req / `60s`.
  - Vượt ngưỡng trả `429 RATE_LIMITED` kèm header `Retry-After`. Tự động tắt khi `NODE_ENV=test`.

### 4.3. RBAC & Các bất biến quản trị (`src/auth/require-user.ts`, `src/modules/admin-users/service.ts`)

- **Mặc định DENY**: mọi endpoint bảo vệ gắn `requireUser(ephemeralStore, db)` hoặc `requireRole(ephemeralStore, db, allowed)`.
  - Plugin Elysia truyền `seed` phụ thuộc vào `ephemeralStore` (và `allowed`) để tránh Elysia deduplicate plugin giữa các test app instance khác nhau.
  - Gắn `Cache-Control: private, no-store` cho mọi phản hồi đã xác thực.
  - Tài khoản không tồn tại hoặc `user_status !== "ACTIVE"` bị từ chối `401 UNAUTHENTICATED` kèm `WWW-Authenticate: Bearer realm="leximpact"`.
  - Thiếu vai trò trong `requireRole` trả `403 FORBIDDEN` và ghi nhận ngay vào `audit_logs` (`action: "ACCESS_DENIED"`, `result: "DENIED"`).
- **Bootstrap Admin**: nếu email đăng ký khớp `BOOTSTRAP_ADMIN_EMAIL` trong `.env`, tài khoản tự nhận thêm vai trò `ADMIN` bên cạnh `PUBLIC_READER`.
- **Bảo vệ quản trị viên cuối cùng**: trong `PATCH /api/v1/admin/users/:user_id`, mọi cập nhật đều chạy trong transaction; nếu thao tác làm mất `ADMIN` đang `ACTIVE` cuối cùng của hệ thống thì ném `409 CANNOT_REMOVE_LAST_ADMIN`.
- **Thu hồi phiên tức thời**: khi Admin chuyển `user_status` sang `SUSPENDED`, service gọi `revokeUserSessions(ephemeralStore, targetUserId)` xóa toàn bộ token đang hoạt động của user khỏi Redis/RAM.

---

## 5. Thiết kế Cơ sở dữ liệu & Migration (`src/db/`, `drizzle/`)

Schema `1.0.0` gồm đúng 3 bảng trong `drizzle/0000_init.sql` (khớp `src/db/schema/`):
- **`users`**: `id` (UUID PK), `email` (unique + CHECK chuẩn hóa lowercase/trim), `display_name` (CHECK 1..120 ký tự sau trim), `password_hash`, `user_status` (`ACTIVE` | `SUSPENDED`), `created_at`, `updated_at` (trigger `trg_users_set_updated_at`).
- **`user_roles`**: khóa chính ghép `(user_id, role)` với `role IN ('PUBLIC_READER', 'LEGAL_PROFESSIONAL', 'CURATOR', 'ADMIN')`, `assigned_by`, `assigned_at`, index `user_roles_role_idx`.
- **`audit_logs`**: append-only (`id`, `actor_id`, `action`, `target_type`, `target_id`, `result`, `before_state`, `after_state`, `ip_address` kiểu `inet`, `user_agent`, `request_id`, `created_at`) kèm 4 index phục vụ lọc/sắp xếp và **trigger `trg_audit_logs_immutable`** chặn mọi `UPDATE`/`DELETE` ở tầng PostgreSQL (ERRCODE `42501`).

### Scripts vận hành DB (`package.json`)
- `bun run db:generate`: sinh migration mới từ thay đổi trong `src/db/schema/`.
- `bun run db:migrate` (`src/db/migrate.ts`): tự động kiểm tra kết nối; nếu PostgreSQL báo `3D000` (database chưa tồn tại), tự kết nối `/postgres` tạo database mục tiêu rồi áp dụng migration.
- `bun run db:reset` (`src/db/reset.ts`): xóa và tạo lại schema `drizzle` + `public` rồi chạy lại migration từ đầu (từ chối chạy nếu `NODE_ENV=production`).

---

## 6. Quy ước Dùng chung & Cạm bẫy Kỹ thuật cần tránh (Gotchas)

1. **Không dùng `t.UnionEnum` bên trong `t.Optional`**:
   - Elysia tự điền phần tử đầu tiên của `t.UnionEnum` làm giá trị mặc định cho field optional (gây sai logic filter/patch).
   - **Cách đúng**: luôn dùng `enumString(VALUES)` từ `src/lib/enum.ts`.
2. **Kiểm soát chặt Query & Body Schema**:
   - Luôn đặt `{ additionalProperties: false }` cho schema query/body để từ chối tham số lạ (`400 INVALID_QUERY_PARAMETER` hoặc `422 VALIDATION_ERROR`).
   - Tham số số nguyên (`page`, `page_size`) dùng `PageQuery` từ `src/lib/pagination.ts` (`multipleOf: 1`) để từ chối số thực như `page=1.5`.
3. **Collection chuẩn & Chống N+1 (`src/lib/pagination.ts`)**:
   - `parseSort(raw, WHITELIST)` luôn kết hợp tie-breaker `asc(table.id)` để phân trang ổn định.
   - `parseFields(raw, WHITELIST)` luôn tự giữ lại trường `id` và ném `400` nếu có field lạ.
   - Gắn header `Link` (RFC 8288) qua `linkHeader(request.url, pagination)`.
   - Khi lấy dữ liệu quan hệ (như vai trò của danh sách user), dùng batch query `inArray(...)` (mẫu `loadRolesMap` trong `src/modules/admin-users/service.ts`) thay vì query trong vòng lặp.
4. **Hành vi `openapi.ts`**:
   - Đọc trực tiếp file YAML tại `OPENAPI_SPEC_PATH` (mặc định `../docs/api-design/open-api.yaml`) một lần lúc nạp module để phục vụ `/api/v1/openapi.json` và `/docs` — giữ `open-api.yaml` làm nguồn sự thật duy nhất (Design-first).

---

## 7. Chiến lược Kiểm thử & Đảm bảo Hợp đồng (CI)

| Lệnh | Phạm vi kiểm tra | Hạ tầng cần |
|---|---|---|
| `bun run lint:spec` | Lint `docs/api-design/open-api.yaml` bằng Spectral | Không cần DB/Server |
| `bun run typecheck` | `tsc --noEmit` cho `src`, `test`, `scripts`, `drizzle.config.ts` | Không cần DB/Server |
| `bun test` | 4 test suite (`auth`, `users-rbac-audit`, `platform`, `contract`) | PGlite + RAM (tự cấp) |
| `bun run test:contract` | Kiểm tra đồng bộ 2 chiều OpenAPI ↔ Routes ↔ Response schemas ↔ Postman ↔ DB schema | PGlite + RAM |
| `bun run test:newman` | Chạy toàn bộ Postman collection qua `scripts/run-newman.ts` | Dùng server `:8000` nếu đang chạy, hoặc tự khởi chạy ephemeral app |
| `bun run ci` | Chạy tuần tự `lint:spec && typecheck && bun test` | Không cần Postgres/Docker |

---

## 8. Checklist Mở rộng cho Phiên bản tiếp theo (`1.1.0+`)

Khi triển khai nhóm tính năng mới (ví dụ lộ trình **`1.1.0`**: `Profiles`, `ExternalSources`, `LegalDocuments`, `DocumentArtifacts` đã thiết kế sẵn 18 operation trong `docs/api-design/open-api.yaml`), thực hiện theo đúng thứ tự:

1. **Hợp đồng API**: kiểm tra/cập nhật `docs/api-design/open-api.yaml` và chạy `bun run lint:spec` đạt 0 error.
2. **Database Schema & Migration**:
   - Thêm bảng vào `src/db/schema/<domain>.ts`, export qua `src/db/schema/index.ts`.
   - Đồng bộ `docs/architecture/database.sql`, sinh migration mới trong `drizzle/` (bổ sung CHECK constraints/triggers SQL nếu cần).
   - Kiểm chứng trên PostgreSQL thật bằng `bun run db:migrate` (hoặc `bun run db:reset` ở dev).
3. **Triển khai Feature Module (`src/modules/<feature>/`)**:
   - Tạo đủ `schemas.ts` (dùng `enumString`, `PageQuery`, `additionalProperties: false`), `service.ts` (transaction, `recordAuditLog`, chỉ throw `ProblemError`), `routes.ts` (gắn `requireUser`/`requireRole`, không trailing slash, hỗ trợ `ETag`/`If-Match` nếu spec yêu cầu).
   - Mount plugin vào group `/api/v1` trong `src/app.ts`.
4. **Cập nhật Kiểm thử & Postman**:
   - Thêm test nghiệp vụ trên PGlite trong `test/<feature>.test.ts`.
   - Mở rộng phạm vi đối chiếu trong `test/contract.test.ts` (bao phủ các route mới từ `open-api.yaml`) và bổ sung request/test script vào `postman/leximpact-v0.postman_collection.json`.
5. **Xác minh trước khi hoàn tất**:
   - Chạy `bun run ci` (0 error, 100% pass).
   - Chạy `bun run test:newman` (0 failures, cả trên ephemeral server và khi có PostgreSQL local).
