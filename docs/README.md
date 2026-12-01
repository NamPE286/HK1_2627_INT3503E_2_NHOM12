# Trung tâm Tài liệu Hệ thống — LexImpact (`docs/`)

Thư mục này lưu toàn bộ đặc tả nghiệp vụ, thiết kế kiến trúc, hợp đồng API, quy chuẩn kỹ thuật và ghi chú phát hành chính thức của **LexImpact**.

---

## 1. Lộ trình Đọc & Tiếp cận Hệ thống (Recommended Reading Order)

Dành cho thành viên mới tiếp cận dự án từ đầu:

1. **Hiểu bài toán & ranh giới nghiệp vụ**: [`api-design/system-specification.md`](./api-design/system-specification.md) — SRS v1.1 (tác nhân, use cases, nguyên tắc thiết kế `BP-01..08`, business rules `BR-001..020`, yêu cầu phi chức năng `NFR-001..020`).
2. **Hiểu lộ trình chia phiên bản gia tăng (`v0 → v6`)**: [`api-design/versioning.md`](./api-design/versioning.md) — phạm vi nghiệp vụ, resources và danh sách endpoint mở rộng ở mỗi phiên bản.
3. **Nắm bức tranh công nghệ & tiêu chuẩn tích hợp**: [`architecture/techstack.md`](./architecture/techstack.md) — Bun, ElysiaJS, Auth nội bộ (Redis/RAM `EphemeralStore`), PostgreSQL 16, Drizzle ORM, OpenAPI 3.1, RFC/OWASP standards.
4. **Nắm thiết kế cơ sở dữ liệu & bộ nhớ đệm**: [`architecture/database.md`](./architecture/database.md) và [`architecture/database.sql`](./architecture/database.sql) — phân tách dữ liệu bền vững (PostgreSQL) và dữ liệu xác thực ngắn hạn (Redis/RAM), ERD, chỉ mục tìm kiếm tiếng Việt.
5. **Xem hợp đồng REST API chi tiết**: [`api-design/open-api.yaml`](./api-design/open-api.yaml) — OpenAPI 3.1.0 cho `v0 + v1`.
6. **Tuân thủ quy chuẩn phát triển & AI agent**: [`ai-rules/`](./ai-rules/00-workflow.md) — quy trình Design-first, REST naming, RFC 9457 errors, phân trang/lọc và domain rules.
7. **Xem trạng thái thực thi từng mốc**: [`release-notes/v0.md`](./release-notes/v0.md).

---

## 2. Danh mục Tài liệu trong `docs/`

| Phân nhóm | Tệp tài liệu | Mô tả ngắn |
|---|---|---|
| **Nghiệp vụ & Lộ trình** | [`api-design/system-specification.md`](./api-design/system-specification.md) | Đặc tả yêu cầu hệ thống (SRS v1.1), `Profile` độc lập, Auth Redis/RAM. |
| | [`api-design/versioning.md`](./api-design/versioning.md) | Lộ trình 7 phiên bản additive `v0 → v6` kèm ma trận truy vết SRS. |
| | [`api-design/open-api.yaml`](./api-design/open-api.yaml) | Hợp đồng OpenAPI 3.1.0 (nguồn sự thật cho Swagger UI & Frontend types). |
| | [`figures/leximpact_use_case_diagram.png`](./figures/leximpact_use_case_diagram.png) | Sơ đồ Use Case tổng thể của hệ thống. |
| **Kiến trúc & Dữ liệu** | [`architecture/techstack.md`](./architecture/techstack.md) | Ngăn xếp công nghệ FE/BE, chuẩn bảo mật, testing pyramid & Docker. |
| | [`../backend-api/ARCHITECTURE.md`](../backend-api/ARCHITECTURE.md) | Kiến trúc nội bộ, phân tầng module, quy ước code & checklist mở rộng `backend-api`. |
| | [`architecture/database.md`](./architecture/database.md) | Kiến trúc lưu trữ PostgreSQL 16 + Redis/RAM keyspace & ERD `v0 + v1`. |
| | [`architecture/database.sql`](./architecture/database.sql) | Script DDL PostgreSQL 16 (`v0 + v1`) có triggers bất biến & index tiếng Việt. |
| **Quy chuẩn (AI Rules)** | [`ai-rules/00-workflow.md`](./ai-rules/00-workflow.md) | Quy trình làm việc Design-first, Git, bằng chứng kiểm thử & pitfalls. |
| | [`ai-rules/01-api-design.md`](./ai-rules/01-api-design.md) | Quy tắc REST path, naming, HTTP methods, OCC (`ETag`) & status codes. |
| | [`ai-rules/02-errors.md`](./ai-rules/02-errors.md) | Định dạng lỗi chuẩn **RFC 9457** (`application/problem+json`) & bảng mã lỗi. |
| | [`ai-rules/03-collections.md`](./ai-rules/03-collections.md) | Phân trang offset + `Link`, lọc, sắp xếp whitelist, sparse fields & chống N+1. |
| | [`ai-rules/04-openapi.md`](./ai-rules/04-openapi.md) | Quy chuẩn soạn thảo & lint OpenAPI 3.1.0 bằng Spectral. |
| | [`ai-rules/11-domain-rules.md`](./ai-rules/11-domain-rules.md) | Bất biến nghiệp vụ pháp lý từ SRS v1.1 và quy tắc đánh số Điều/Khoản/Điểm. |
| **Phát hành (Releases)** | [`release-notes/v0.md`](./release-notes/v0.md) | Ghi chú phát hành phiên bản `v0` (Auth Redis/RAM, RBAC, Admin Users, Audit Logs). |

---

## 3. Hướng dẫn Chuẩn bị Tài nguyên Phát triển

1. **Cài đặt Runtime**: Cài **Bun `>= 1.4`** (`curl -fsSL https://bun.sh/install | bash`) để chạy `backend-api`, test suite và lint spec.
2. **Database & Cache**:
   - **Test tự động (`bun test`)**: Không cần cài Postgres hay Redis — bộ test chạy **PGlite** (Postgres WASM in-memory) và **InMemoryTTLStore** (RAM).
   - **Chạy local dev / Postman**: Cần **PostgreSQL 16** (Docker hoặc bản cài máy) và khuyến nghị **Redis 7** (nếu không bật Redis, API tự động dùng RAM fallback).
3. **Kiểm tra chất lượng tài liệu API**: Chạy `bun run lint:spec` trong [`backend-api`](../backend-api/README.md) sau mọi thay đổi đối với [`open-api.yaml`](./api-design/open-api.yaml).
