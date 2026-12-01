# Kiến trúc Công nghệ & Ngăn xếp Kỹ thuật (Tech Stack) — LexImpact

Tài liệu này cung cấp cái nhìn toàn cảnh theo hướng **từ trên xuống (top-down, diễn dịch)** về toàn bộ công nghệ, thư viện, dịch vụ hạ tầng và **các tiêu chuẩn kỹ thuật (RFC / ISO / OWASP)** được tích hợp để xây dựng hệ thống **LexImpact**.

---

## 1. Tổng quan Kiến trúc & Bức tranh Công nghệ

**LexImpact** là ứng dụng web quản lý, biên tập có cấu trúc và đánh giá tác động của văn bản quy phạm pháp luật, được xây dựng đồng nhất bằng **TypeScript** từ giao diện người dùng (Frontend) đến dịch vụ lõi (Backend) và kiểm thử.

Ở cấp độ tổng quan nhất, hệ thống tách làm ba lớp vận hành chính:
- **Trình duyệt (SPA)** và **Client tích hợp ngoài (CLI / Script / Postman)** giao tiếp qua HTTP REST.
- **Reverse Proxy (Nginx / Vite Proxy)** đóng vai trò cổng vào hợp nhất cùng nguồn gốc (*same-origin*) cho trình duyệt.
- **API Process phi trạng thái (Stateless API)** xử lý nghiệp vụ và xác thực, tách rạch ròi: dữ liệu bền vững đặt xuống **PostgreSQL 16** và **FileStorage**; toàn bộ trạng thái xác thực ngắn hạn (session, bearer token, verification token, rate limit, idempotency) đặt trên **Redis** (tự động fallback sang **RAM in-memory** khi chưa triển khai Redis).

| Tầng (Layer) | Công nghệ chủ đạo | Vai trò cốt lõi |
|---|---|---|
| **Frontend (Web SPA)** | React 19, Vite 8, React Router 7, TanStack Query 5 | Giao diện tra cứu, quản lý workspace, cache server-state |
| **Soạn thảo & Lược đồ** | TipTap 3 (ProseMirror), React Flow (`@xyflow/react`) | Biên tập nội dung JSON có cấu trúc; vẽ lược đồ tác động |
| **Reverse Proxy** | Nginx `1.27-alpine` (Prod), Vite Dev Proxy (Dev) | Phục vụ static SPA và proxy `/api/*`, `/docs` về Backend |
| **Backend Runtime & HTTP** | Bun `1.4`, ElysiaJS, TypeBox, Zod | Runtime TypeScript hiệu năng cao, định tuyến, validate HTTP & Env |
| **Xác thực & Phiên** | Better Auth (`bearer`, `openAPI`, `secondaryStorage`), Argon2id (`Bun.password`) | Đăng ký/đăng nhập, cookie + bearer, rate limit; session/token lưu trên Redis (fallback RAM) |
| **Auth State & Cache** | **Redis 7** *(fallback In-Memory RAM `Map` TTL)* | Lưu `session`, `bearer` token, `verification` token, `rate_limit` và `idempotency_keys` (không lưu trên SQL DB) |
| **Dữ liệu & ORM** | PostgreSQL 16, `pg` (`node-postgres`), Drizzle ORM, `drizzle-kit` | Lưu trữ dữ liệu nghiệp vụ bền vững + JSONB, query type-safe, SQL migration |
| **Lưu trữ Tệp** | Port `FileStorage` (Local Disk / Docker volume) | Lưu tệp gốc HTML/PDF/DOCX tách rời khỏi DB |
| **Hợp đồng API (Contract)** | OpenAPI 3.1, Swagger UI, Spectral, `openapi-typescript` | Thiết kế API-first, kiểm chuẩn spec, sinh type tự động cho FE |
| **Kiểm thử & Đóng gói** | `bun:test`, PGlite (WASM), Vitest, Newman, k6, Docker Compose | Test integration không cần Docker, load test, đóng gói tái hiện |

### Kiến trúc tổng thể hệ thống

```mermaid
flowchart LR
    subgraph Client
      SPA["React SPA (Vite)<br/>better-auth/react · TipTap · React Flow"]
      EXT["Postman / script / app khác<br/>Authorization: Bearer"]
    end
    subgraph Server["docker compose"]
      WEB["nginx (web)<br/>static + proxy /api & /docs"]
      API["Bun + ElysiaJS<br/>/api/auth/* (Better Auth)<br/>/api/v1/* · /docs · /healthz · /readyz"]
      REDIS[("Redis 7 (fallback RAM)<br/>session · bearer · verification<br/>rate-limit · idempotency")]
      DB[("PostgreSQL 16<br/>user/roles/audit + profiles<br/>+ legal_documents + artifacts")]
      FS[("FileStorage<br/>volume uploads")]
    end
    SPA -- "cookie phiên httpOnly" --> WEB --> API
    EXT -- "HTTPS JSON" --> API
    API -- "secondaryStorage (TTL)" --> REDIS
    API -- "Drizzle ORM (pg)" --> DB
    API -- "HTML/PDF/DOCX" --> FS
```

### Luồng tương tác đầu-cuối (End-to-End Request Flow)

Biểu đồ tuần tự dưới đây minh họa luồng đi xuyên suốt các thành phần từ khi đăng nhập, tạo văn bản trong Profile, đính kèm tệp nguồn bất biến cho tới truy vấn danh sách có phân trang:

```mermaid
sequenceDiagram
    participant U as SPA
    participant A as API (Elysia)
    participant BA as Better Auth
    participant R as Redis (fallback RAM)
    participant D as PostgreSQL
    participant S as FileStorage
    U->>A: POST /api/auth/sign-in/email
    A->>BA: handler(request)
    BA->>R: INCR rate-limit (5 req/60s)
    BA->>D: SELECT user + account (Argon2id verify)
    BA->>R: SET better-auth:session:{token} (TTL 7d)
    BA-->>U: 200 + Set-Cookie session (+ set-auth-token)
    U->>A: POST /api/v1/profiles/{profile_id}/legal-documents (cookie)
    A->>R: GET better-auth:session:{token} -> user
    A->>D: check ADMIN role & INSERT legal_documents
    A-->>U: 201 Location + ETag W/"1"
    U->>A: POST /api/v1/legal-documents/{id}/artifacts (multipart)
    A->>A: size <= 20MB, magic bytes, sha256
    A->>S: put(profile/doc/artifact)
    A->>D: INSERT document_artifacts
    A-->>U: 201 Location
    U->>A: GET /api/v1/legal-documents?page=1&sort=-promulgation_date
    A->>D: SELECT ... WHERE profile.visibility = PUBLIC & data_status = PUBLISHED
    A-->>U: 200 { data, pagination } + Link
```

---

## 2. Công nghệ Backend (API Service)

Backend được thiết kế theo mô hình **Modular Monolith** đặt tại cổng `8000`, nhận toàn bộ phụ thuộc (`db`, `auth`, `config`, `storage`) qua **Factory Dependency Injection (`createApp(deps)`)** để dễ dàng hoán đổi giữa môi trường chạy thật và môi trường kiểm thử.

### 2.1. Runtime & Ngôn ngữ: Bun + TypeScript
- **Bun (`oven/bun:1.4`)**: Đảm nhiệm đồng thời 4 vai trò: JavaScript/TypeScript runtime, trình quản lý gói (`bun.lock`), test runner (`bun:test`), và cung cấp các API mật mã native viết bằng C++/Zig (`Bun.password` cho Argon2id, `Bun.CryptoHasher` cho SHA-256) mà không cần cài thêm thư viện native bên ngoài hay công cụ biên dịch C++.
- **TypeScript (`5.9.3`, strict mode)**: Kiểm tra kiểu tĩnh trên toàn bộ tầng schema, service và route.

### 2.2. Web Framework & CORS: ElysiaJS + `@elysiajs/cors`
- **ElysiaJS (`1.4.32`)**: Framework HTTP tối ưu riêng cho Bun, xây dựng trực tiếp trên **WHATWG Fetch Standard** (`Request`, `Response`, `Headers`, `FormData`).
  - **Modular Scoping**: Gom nhóm route theo tiền tố `.group("/api/v1", ...)` và gắn middleware xác thực cục bộ bằng plugin `.resolve({ as: "scoped" })`.
  - **Lifecycle Hooks**: Kiểm soát request xuyên suốt qua `onRequest` (gắn `X-Request-Id`, security headers, kiểm tra `Content-Type`), `onError` (chuẩn hóa lỗi toàn cục) và `onAfterResponse` (ghi log có cấu trúc kèm thời gian xử lý).
  - **Zero-Socket Testing**: Cho phép gọi `app.handle(new Request(...))` trực tiếp trong bộ nhớ mà không cần mở cổng TCP.
- **`@elysiajs/cors` (`1.4.3`)**: Hiện thực **Fetch Standard CORS** với `credentials: true` (cho phép gửi cookie qua origin được whitelist trong `CORS_ORIGINS`), khai báo tường minh `allowedHeaders` (`Authorization`, `Content-Type`, `If-Match`, `If-None-Match`, `Idempotency-Key`, `X-Request-Id`) và `exposeHeaders` (`ETag`, `Location`, `Link`, `X-Request-Id`, `Retry-After`, `set-auth-token`).

### 2.3. Validation tầng biên & Cấu hình: TypeBox + Zod
- **TypeBox (`t` tích hợp sẵn trong Elysia)**: Tuân thủ đặc tả **JSON Schema (Draft-07 / 2020-12)**. Dùng để khai báo schema kiểm tra `params`, `query`, `body` ngay trên từng route (ép kiểu `format: "uuid"`, `format: "email"`, `format: "date"`, chặn thừa trường bằng `additionalProperties: false`) và tự động suy diễn kiểu tĩnh TypeScript.
- **Zod (`4.6.7`)**: Dùng riêng cho việc kiểm tra biến môi trường khi khởi động theo phương pháp **The Twelve-Factor App** (ép kiểu `PORT`, `UPLOAD_MAX_BYTES`, kiểm tra `BETTER_AUTH_SECRET >= 32` ký tự và fail-fast ngay lập tức nếu thiếu cấu hình).

### 2.4. Cơ sở dữ liệu & ORM: PostgreSQL 16 + `pg` + Drizzle ORM
- **PostgreSQL 16 (`postgres:16-alpine`)**: Cơ sở dữ liệu quan hệ ACID, được chọn nhờ các tính năng cốt lõi phục vụ bài toán văn bản luật:
  - Kiểu `JSONB` lưu nội dung cấu trúc TipTap và lược đồ React Flow.
  - **Partial Unique Index** (`UNIQUE(workspace_id, number) WHERE deleted_at IS NULL`) cho phép tái sử dụng số hiệu sau khi xóa mềm văn bản nháp.
  - Toàn vẹn tham chiếu `ON DELETE CASCADE` và kiểu thời gian `timestamptz` chuẩn hóa theo **ISO 8601 / RFC 3339**.
- **Driver `pg` (`node-postgres` `8.23.1`)**: Kết nối tới PostgreSQL qua giao thức wire-protocol thông qua Connection Pool (`pg.Pool` cấu hình tối đa 10 kết nối).
- **Drizzle ORM (`0.45.4`) + `drizzle-kit` (`0.31.11`)**: Query builder thuần SQL-close (truy vấn bám sát SQL gốc, type-safe từng cột). `drizzle-kit` đọc schema TypeScript để sinh các file SQL migration tường minh, giúp lập trình viên đọc và review trực tiếp câu lệnh DDL trước khi áp dụng.

### 2.5. Lưu trữ tệp nhị phân (`FileStorage`)
- Hệ thống áp dụng mẫu thiết kế **Port / Adapter** thông qua interface `FileStorage` (`put`, `get`, `delete`).
- Phiên bản hiện tại cài đặt adapter ghi xuống đĩa cục bộ (ánh xạ vào named volume `uploads` khi chạy Docker), tách biệt hoàn toàn với thư mục web tĩnh và sẵn sàng thay thế bằng **S3-compatible Object Storage** (AWS S3, Cloudflare R2, MinIO) mà không thay đổi bất kỳ route hay API contract nào.

### 2.6. Thiết kế API theo Hợp đồng (Design-First): OpenAPI 3.1 + Swagger UI + Spectral
- **OpenAPI Specification 3.1.0** (tương thích hoàn toàn JSON Schema 2020-12): Hợp đồng API được viết trước tại file `openapi.yaml`.
- **`yaml` (`2.9.1`)**: Parse file YAML contract thành JSON động tại `/api/v1/openapi.json`.
- **Swagger UI (`swagger-ui-dist@5.17.14`)**: Giao diện thử nghiệm API tương tác phục vụ tại `/docs` (cấu hình `withCredentials: true` và `persistAuthorization: true`).
- **Spectral (`@stoplight/spectral-cli` `6`)**: Linter tự động kiểm tra chất lượng file OpenAPI theo ruleset riêng (bắt buộc kebab-case cho URL, `snake_case` cho JSON/query, không dùng động từ trong path, mỗi endpoint phải khai báo ít nhất một phản hồi `4xx`).

---

## 3. Công nghệ Frontend (Web SPA)

Frontend là một **Single Page Application (SPA)** thuần TypeScript, giao tiếp với API qua proxy cùng origin để hưởng lợi trực tiếp từ cookie bảo mật.

- **React 19 (`19.3.1`) + Vite 8 (`8.3.8`) + `@vitejs/plugin-react` (`6.3.0`)**:
  - Vite đóng gói bundle sản phẩm tĩnh; trong môi trường phát triển (`vite dev`), Vite bật reverse proxy chuyển tiếp `/api/*` sang Backend (`http://localhost:8000`) với `changeOrigin: false` để cookie phiên hoạt động trên cùng origin.
- **React Router v7 (`^7`)**:
  - Điều hướng phía client, bọc các route nghiệp vụ trong component bảo vệ `<RequireAuth>` để kiểm tra phiên đăng nhập trước khi render.
- **TanStack Query v5 (`5.108.4`)**:
  - Quản lý trạng thái bất đồng bộ từ server (server-state caching), hỗ trợ `keepPreviousData` khi chuyển trang/lọc danh sách văn bản, tự động làm mới dữ liệu sau `mutation`, và thực hiện `queryClient.clear()` khi đăng xuất để tránh rò rỉ cache giữa các tài khoản trên cùng trình duyệt.
- **TipTap v3 (`@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit` `3.35.0`)**:
  - Trình soạn thảo rich-text xây dựng trên nhân **ProseMirror**.
  - Lưu trữ nội dung dưới dạng **JSON có cấu trúc (`type: "doc"`)** thay vì HTML thô (chống XSS và tạo nguồn dữ liệu chuẩn xác để Backend phân tích thành cây Chương/Mục/Điều/Khoản/Điểm).
- **React Flow (`@xyflow/react` `^12`)**:
  - Thư viện dựng canvas tương tác (kéo thả node, nối cạnh có hướng, zoom/pan) cho chức năng vẽ lược đồ quan hệ và tác động văn bản, xuất toàn bộ đồ thị ra JSONB để lưu xuống server.
- **`better-auth/react` (`1.7.28`)**:
  - SDK chính thức phía client của Better Auth cung cấp `signUp.email`, `signIn.email`, `signOut`, `useSession`. Mọi request gửi qua `fetch` đều bật `credentials: "include"` để trình duyệt tự đính kèm cookie `HttpOnly` (không lưu token nhạy cảm trong `localStorage`).
- **`openapi-typescript` (`7.13.0`)**:
  - Công cụ sinh mã tĩnh chuyển đổi trực tiếp đặc tả **OpenAPI 3.1** thành file định nghĩa TypeScript (`schema.d.ts`). Khi Backend thay đổi hợp đồng API, trình biên dịch TypeScript của Frontend sẽ báo lỗi ngay lập tức nếu code gọi API lệch schema.

---

## 4. Xác thực, Phân quyền & Bảo mật

### 4.1. Cơ chế Xác thực với Better Auth & Các chuẩn tích hợp

Một câu hỏi phổ biến khi mới tiếp cận là: *"Better Auth có sử dụng OAuth 2.0 không?"*

- **Phạm vi chuẩn của Better Auth**: Better Auth là một thư viện xác thực hiện đại hỗ trợ đầy đủ hệ sinh thái chuẩn công nghiệp như **OAuth 2.0 (RFC 6749)** và **OpenID Connect (OIDC)** thông qua các social/OAuth providers.
- **Chuẩn thực tế được kích hoạt trong dự án**: Để tối ưu độ trễ và thu hồi phiên tức thì mà **không tạo tải lên cơ sở dữ liệu quan hệ**, dự án cấu hình Better Auth chạy luồng **Email + Password Credentials** kết hợp **Redis `secondaryStorage` (fallback sang RAM in-memory khi chưa cấu hình `REDIS_URL`)** với `storeSessionInDatabase: false`:

| Thành phần trong Better Auth | Tiêu chuẩn / Đặc tả áp dụng | Cách hiện thực trong hệ thống |
|---|---|---|
| **Session & Token Storage (Redis / Fallback RAM)** | **OWASP Session Management Cheat Sheet** | Toàn bộ `session`, `bearer` token và `verification` token lưu trên **Redis** qua interface `secondaryStorage` (`get`, `set(key, val, ttl)`, `delete`, `storeSessionInDatabase: false`, TTL 7 ngày, trượt gia hạn `updateAge` mỗi 24 giờ). Khi chưa có `REDIS_URL`, hệ thống tự fallback sang `InMemoryTTLStore` trong RAM. Thu hồi phiên bằng `DEL` trong O(1), không tạo bảng `session` trên PostgreSQL. |
| **Cookie cho Trình duyệt** | **RFC 6265** (HTTP State Management Mechanism) | Cấp cookie `better-auth.session_token` với cờ `HttpOnly` (chặn JS đọc), `SameSite=Lax` (giảm thiểu CSRF) và `Secure` ở môi trường `production`. |
| **Bearer Token cho API Client** | **RFC 6750** (OAuth 2.0 Bearer Token Usage) | Kích hoạt plugin `bearer()` của Better Auth: trả token qua header `set-auth-token` khi đăng nhập/đăng ký và cho phép client gửi `Authorization: Bearer <token>`. Route thiếu xác thực trả `401` kèm header `WWW-Authenticate: Bearer realm="leximpact"`. |
| **Băm mật khẩu** | **RFC 9106 (Argon2)** & **OWASP Password Storage** | Ghi đè hàm hash/verify bằng `Bun.password` sử dụng biến thể **Argon2id** (`memoryCost = 65536 KiB` = 64 MiB, `timeCost = 3`) để kháng tấn công GPU/ASIC. Chỉ hash mật khẩu bền vững và định danh user mới lưu trên PostgreSQL. |
| **Chống Brute-Force & CSRF** | **OWASP API Security** | Rate limit dạng cửa sổ trượt chạy trên **Redis** (`rateLimit.storage: "secondary-storage"`, fallback `"memory"` khi chưa có Redis): `5 req/60s` cho đăng nhập, `3 req/60s` cho đăng ký, `100 req/60s` chung cho `/api/auth/*`; kiểm tra `Origin` qua `trustedOrigins`. |
| **Tài liệu Auth tự động** | **OpenAPI 3.1** | Kích hoạt plugin `openAPI()` để tự động xuất bản đặc tả riêng của các endpoint auth tại `/api/auth/reference`. |

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant R as Redis (fallback RAM)
    participant D as PostgreSQL
    C->>A: POST /api/auth/sign-in/email {email, password} (Origin hợp lệ)
    A->>R: Check & INCR rate-limit (5/phút)
    A->>D: SELECT user + account (Argon2id verify)
    A->>R: SET better-auth:session:{token} (TTL = 7 ngày)
    A-->>C: 200 · Set-Cookie better-auth.session_token (httpOnly, SameSite=Lax) · set-auth-token
    C->>A: GET /api/v1/profiles/{profile_id}/legal-documents (cookie hoặc Bearer)
    A->>R: GET better-auth:session:{token} -> user (O(1), không chạm DB session)
    A->>D: Check RBAC / Profile visibility & SELECT legal_documents
    A-->>C: 200 (dữ liệu hợp lệ theo quyền)
    C->>A: POST /api/auth/sign-out
    A->>R: DEL better-auth:session:{token} -> token cũ trả 401 ngay
```

### 4.2. Phân quyền Đa Tenant (Workspace RBAC) & Đối chiếu OWASP API Top 10 (2023)

Mọi endpoint dưới `/api/v1/*` áp dụng nguyên tắc **Default Deny** thông qua plugin `requireUser` (từ chối `401` nếu không có session hợp lệ và gắn `Cache-Control: private, no-store`), sau đó kiểm soát quyền theo mô hình **Workspace RBAC** (`OWNER` có quyền `READ`/`WRITE`/chia sẻ; `VIEWER` chỉ có quyền `READ` và tự rời workspace).

| Rủi ro (OWASP API Top 10 - 2023) | Biện pháp kiểm soát kỹ thuật trong hệ thống |
|---|---|
| **API1: Broken Object Level Authorization (BOLA)** | Mọi truy vấn đi qua `requireWorkspace` hoặc truy ngược `workspace_id` của bản ghi cha. Người ngoài workspace luôn nhận **`404`** (**Anti-Enumeration** — không lộ sự tồn tại của UUID); `VIEWER` cố ghi nhận **`403`**. |
| **API2: Broken Authentication** | Better Auth quản lý phiên trên **Redis (fallback RAM)** có thể thu hồi tức thì (`DEL`), mật khẩu Argon2id, rate limit đăng nhập/đăng ký trên Redis/RAM. |
| **API3: Broken Object Property Level Authorization** | Mọi DTO đầu vào bật `additionalProperties: false` (chống Mass Assignment); DTO đầu ra lọc thủ công từng trường (ẩn `deleted_at`, `storage_key`, `password`, token). |
| **API4: Unrestricted Resource Consumption** | Giới hạn `page_size <= 100`, giới hạn dung lượng upload `<= 20 MB`, rate limit cho auth endpoints. |
| **API5: Broken Function Level Authorization** | Không phơi bày route admin; phân tách rõ thao tác `READ` vs `WRITE` tại tầng service. |
| **API8: Security Misconfiguration** | Whitelist CORS `origins`, gắn `X-Content-Type-Options: nosniff`, bật `Secure` cookie ở production, lỗi 500 trả thông điệp trung tính (không lộ stack trace/SQL). |
| **API9: Improper Inventory Management** | Bài kiểm thử contract tự động đối chiếu danh sách route đang chạy trên ElysiaJS phải là tập con của `openapi.yaml`. |

### 4.3. Bảo mật Tải tệp nhị phân (File Upload & Download)
- **Kiểm tra chữ ký tệp (Magic Bytes Sniffing)**: Hệ thống không tin tưởng `Content-Type` hay phần mở rộng do client gửi lên, mà đọc 4096 byte đầu để đối chiếu cấu trúc thực:
  - **PDF (ISO 32000)**: Bắt buộc bắt đầu bằng chuỗi byte `%PDF-` (`0x25 0x50 0x44 0x46 0x2D`).
  - **DOCX (OOXML — ISO/IEC 29500)**: Bắt buộc bắt đầu bằng header ZIP container `PK\x03\x04` (`0x50 0x4B 0x03 0x04`).
  - **TXT (RFC 3629 UTF-8)**: Giải mã `TextDecoder("utf-8", { fatal: true })` hợp lệ và không chứa byte `NUL` (`0x00`).
- **Chống trùng lặp & Toàn vẹn dữ liệu (FIPS 180-4)**: Tính mã băm mật mã **SHA-256** qua `Bun.CryptoHasher`, kết hợp Unique Index `(document_id, sha256)` để trả `409` nếu upload trùng nội dung và dùng làm Strong `ETag` khi tải về.
- **Tải về an toàn (RFC 6266 & RFC 8187)**: Làm sạch tên file gốc, lưu file vật lý dưới khóa UUID không đoán trước (`<workspaceId>/<documentId>/<fileId>`), hoàn tác (rollback) xóa file nếu ghi DB lỗi, và trả header `Content-Disposition: attachment; filename*=UTF-8''...` để ngăn trình duyệt thực thi nội dung tệp trực tiếp (chống Stored XSS).

---

## 5. Chuẩn Giao tiếp API, Tính nhất quán & Vận hành

| Tiêu chuẩn / Đặc tả | Phạm vi áp dụng trong hệ thống |
|---|---|
| **RFC 9110** (HTTP Semantics & Conditional Requests) | • Sử dụng đúng ngữ nghĩa status code: `201` + `Location`, `204`, `304`, `400` (lỗi query/params), `409` (trùng lặp / sai chuyển trạng thái), `412` (lệch ETag), `413` (file quá lớn), `415` (sai Media Type), `422` (lỗi nghiệp vụ/body), `428` (thiếu `If-Match`).<br/>• Kiểm soát xung đột đồng thời (**Optimistic Concurrency Control**) bằng Weak `ETag: W/"<version>"`, `If-Match` và `If-None-Match` kết hợp cập nhật nguyên tử tại DB (`WHERE id = ? AND version = ?`). |
| **RFC 9457** (Problem Details for HTTP APIs) | Mọi phản hồi lỗi trên API nghiệp vụ trả `Content-Type: application/problem+json` với cấu trúc đồng nhất: `type`, `title`, `status`, `detail`, `instance`, `code`, `request_id` và `errors[]` (chi tiết từng field). |
| **RFC 7396** (JSON Merge Patch) | Các endpoint cập nhật bộ phận (`PATCH`) chấp nhận cả `application/json` và `application/merge-patch+json`. |
| **RFC 8288** (Web Linking) | Các endpoint phân trang đính kèm header HTTP `Link` chứa các quan hệ `rel="first"`, `rel="last"`, `rel="prev"`, `rel="next"`. |
| **URI Versioning & SemVer 2.0.0** | Định phiên bản API công khai trên đường dẫn `/api/v1`; tài liệu contract quản lý phiên bản theo Semantic Versioning `1.0.0` (dự trù lộ trình chuyển phiên bản qua header `Deprecation` và `Sunset` theo **RFC 8594**). |
| **Observability & Health Probes** | Ghi log JSON một dòng ra `stdout`/`stderr` gắn `request_id` và `duration_ms` (tự động cảnh báo `warn` khi `> 500ms`); cung cấp endpoint chuẩn cloud-native `/healthz` (liveness) và `/readyz` (readiness kiểm tra kết nối DB). |

---

## 6. Kiểm thử, Đóng gói & Hạ tầng Triển khai

### 6.1. Kim tự tháp Kiểm thử (Testing Pyramid)

| Tầng kiểm thử | Công cụ / Thư viện | Cơ chế thực thi & Mục tiêu |
|---|---|---|
| **Unit Test** | `bun:test` | Kiểm thử logic nghiệp vụ thuần không phụ thuộc DB/HTTP (quy tắc đánh số Chương/Mục/Điều/Khoản/Điểm tiếng Việt, tạo trích dẫn). |
| **Integration / API Test** | `bun:test` + `app.handle()` + **PGlite (`0.6.0`)** | **PGlite** chạy PostgreSQL biên dịch sang WebAssembly ngay trong RAM. Bộ test nạp đúng các file SQL migration thật từ `drizzle/` và gọi thẳng `app.handle(Request)` — kiểm thử full-stack Auth + Drizzle + Elysia trong vài giây mà không cần Docker. |
| **Contract Test** | `bun:test` + **Spectral (`6`)** + `openapi-typescript` | Kiểm tra mọi route `/api/v1/*` trong code đều khớp `openapi.yaml`; lint cú pháp/quy chuẩn OpenAPI; kiểm tra tính tương thích kiểu của Frontend. |
| **Frontend Component/Client Test** | **Vitest (`5.1.1`)** + **Testing Library** + **jsdom** | Kiểm thử API client wrapper, parse lỗi `application/problem+json`, ép kiểu query `snake_case`. |
| **Black-box E2E API Test** | **Postman + Newman (`^6.2.3`)** | Chạy bộ Postman Collection tự động qua CLI kiểm tra luồng thực tế trên server kết nối PostgreSQL thật. |
| **Load / Performance Test** | **k6** | Mô phỏng tải người dùng ảo (ramping tới 50 VU), đo ngưỡng hiệu năng (SLO: `p(95) < 300ms`, tỷ lệ lỗi `< 1%`). |

### 6.2. Đóng gói & Triển khai (Docker, Docker Compose & Nginx)

Hệ thống đóng gói thành các container trong Docker Compose:

1. **`db` (`postgres:16-alpine`)**: Chạy PostgreSQL 16 với volume bền vững `pgdata` và `healthcheck` dùng `pg_isready`.
2. **`redis` (`redis:7-alpine`, tùy chọn)**: Lưu trạng thái xác thực động (session, token, rate limit, idempotency key) với TTL native; nếu không cấu hình `REDIS_URL`, API tự fallback sang bộ nhớ RAM in-memory.
3. **`api` (Multi-stage build trên `oven/bun:1.4`)**:
   - Stage `deps` cài đặt riêng `--production` dependencies theo `bun.lock` (`--frozen-lockfile`).
   - Stage `runtime` chạy dưới tài khoản không đặc quyền **`USER bun`**, gắn `HEALTHCHECK` gọi `/healthz` mỗi 10s, gắn volume `uploads` tại `/app/api/storage`, tự động chạy `bun src/db/migrate.ts` trước khi khởi động server.
4. **`web` (Multi-stage build `oven/bun:1.4` → `nginx:1.27-alpine`)**:
   - Build giao diện React thành file tĩnh, nạp vào Nginx `1.27-alpine` lắng nghe cổng `80` (ánh xạ ra cổng `8080` trên host).
   - **Cấu hình Nginx Same-Origin Proxy**: Phục vụ SPA tại `/`, chuyển tiếp `/api/` và `/docs` sang `http://api:8000` kèm `Host` và `X-Forwarded-For`. Đặt `client_max_body_size 25m` (lớn hơn ngưỡng 20 MB của Backend) để tệp vượt dung lượng đi qua tới API và nhận phản hồi `413` đúng chuẩn RFC 9457 thay vì trang HTML lỗi mặc định của Nginx.

---

## 7. Danh mục Dependencies Đầy đủ & Các Đánh đổi Kiến trúc

### 7.1. Bảng tổng hợp Dependencies

#### Backend (`api/package.json`)
| Nhóm | Gói (Package) | Phiên bản | Mục đích |
|---|---|---|---|
| **Production** | `elysia` | `1.4.32` | HTTP framework & TypeBox validation |
| | `@elysiajs/cors` | `1.4.3` | CORS middleware cho Elysia |
| | `better-auth` | `1.7.28` | Hệ thống Auth (`secondaryStorage` Redis/RAM, Argon2id hook, bearer, openAPI) |
| | `drizzle-orm` | `0.45.4` | Type-safe SQL ORM |
| | `pg` | `8.23.1` | PostgreSQL connection pool driver |
| | `zod` | `4.6.7` | Validate biến môi trường |
| | `yaml` | `2.9.1` | Parse `openapi.yaml` phục vụ `/api/v1/openapi.json` |
| **Development & Test** | `@electric-sql/pglite` | `0.6.0` | PostgreSQL WASM in-memory cho integration test |
| | `drizzle-kit` | `0.31.11` | Sinh SQL migration từ Drizzle schema |
| | `@stoplight/spectral-cli` | `6` | Lint đặc tả OpenAPI |
| | `newman` | `^6.2.3` | Chạy Postman collection từ CLI |
| | `typescript` / `@types/bun` / `@types/pg` | `5.9.3` / `^1.4.5` / `^8.23.1` | Kiểm tra kiểu tĩnh TypeScript |

#### Frontend (`frontend/package.json`)
| Nhóm | Gói (Package) | Phiên bản | Mục đích |
|---|---|---|---|
| **Production** | `react`, `react-dom` | `19.3.1` | Thư viện giao diện UI |
| | `react-router` | `^7` | Client-side routing & bảo vệ route |
| | `@tanstack/react-query` | `5.108.4` | Quản lý cache và server state |
| | `better-auth` (`better-auth/react`) | `1.7.28` | Client hooks/API giao tiếp với `/api/auth/*` |
| | `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit` | `3.35.0` | Trình soạn thảo văn bản pháp luật có cấu trúc |
| | `@xyflow/react` | `^12` | Canvas vẽ lược đồ tương tác |
| **Development & Test** | `vite`, `@vitejs/plugin-react` | `8.3.8`, `6.3.0` | Dev server (proxy `/api`) và bundler |
| | `openapi-typescript` | `7.13.0` | Sinh TypeScript types từ file OpenAPI YAML |
| | `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` | `5.1.1`, `^16.3.3`, `^8.0.0`, `^31.0.1` | Unit & component test cho Frontend |
| | `typescript`, `@types/node`, `@types/react*` | `5.9.3`, `22`, `19.3.x` | Kiểm tra kiểu tĩnh |

### 7.2. Tổng hợp các Đánh đổi Kiến trúc (Trade-offs)

| Quyết định | Lựa chọn hiện tại | Phương án thay thế | Lý do & Hệ quả |
|---|---|---|---|
| **Runtime & Framework** | Bun + ElysiaJS | FastAPI (Python) / Express + Mongoose | Dùng chung TypeScript cho toàn bộ FE/BE/Test; tích hợp trực tiếp được Better Auth; dữ liệu pháp lý có quan hệ chặt chẽ nên ưu tiên PostgreSQL thay vì NoSQL. |
| **Quản lý Phiên & Rate Limit** | Better Auth + **Redis `secondaryStorage`** (fallback RAM) | Lưu bảng `session` trên PostgreSQL hoặc tự viết JWT | Thu hồi phiên tức thì O(1) không chạm DB quan hệ, tự động hết hạn bằng TTL native của Redis, dễ chạy local/dev bằng RAM fallback khi chưa bật Redis. |
| **Phân trang** | Offset (`page` / `page_size`) | Cursor-based Pagination | Giao diện cần nhảy tới số trang bất kỳ và hiển thị tổng số trang; quy mô bản ghi mỗi workspace ở mức vừa phải (< 100k dòng). |
| **Upload File** | Tách 2 bước (JSON metadata → Multipart file) | 1 request `multipart` gộp chung | Giữ JSON schema validation chặt chẽ; cho phép upload nhiều tệp và retry độc lập từng tệp. |
| **Biểu diễn nội dung** | Danh sách phẳng block JSON TipTap + server parse ra cây | Cây lồng nhau cứng ngay trong editor | Giúp thao tác gõ/cắt/dán tự nhiên; server giữ vai trò *Single Source of Truth* để kiểm chuẩn cấu trúc và bảo vệ tham chiếu. |
| **Lưu trữ Lược đồ** | Cột `JSONB` nguyên khối (`nodes`, `edges`) | Tách bảng quan hệ `nodes` và `edges` | Canvas đọc/ghi cả đồ thị cùng lúc với `If-Match`, không có nhu cầu query từng node riêng lẻ bằng SQL. |
