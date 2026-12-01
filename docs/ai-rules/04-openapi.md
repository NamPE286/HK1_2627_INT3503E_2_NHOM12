# 04 — OpenAPI specification

## 04.1 Nguồn sự thật (MUST)
- File contract chính thức: [`docs/api-design/open-api.yaml`](../api-design/open-api.yaml), chuẩn **OpenAPI 3.1.0**. Mọi thay đổi API phải sửa file này trước.
- Backend phục vụ **chính file contract này** qua [`backend-api/src/openapi.ts`](../../backend-api/src/openapi.ts) tại `/api/v1/openapi.json` và Swagger UI tại `/docs`.
- Toàn bộ endpoint `/api/v1/*` (bao gồm cụm `/api/v1/auth/*` dưới tag `Auth`) đều phải khai báo đầy đủ trong `open-api.yaml`.
- [`backend-api/test/contract.test.ts`](../../backend-api/test/contract.test.ts) bảo đảm **đối chiếu 2 chiều 1-1** giữa mọi route `/api/v1/*` runtime, `open-api.yaml` và bộ Postman.

## 04.2 Cấu trúc (MUST)
- `info` có `title`, `version` (semver `1.x`), `contact`, `description` (ngắn gọn: phạm vi hiện tại, auth Bearer/Cookie trên Redis/RAM, health probes `/healthz` & `/readyz`).
- `servers`: local (`http://localhost:8000/api/v1`) và staging (`https://staging.leximpact.example/api/v1`).
- `tags` phân theo từng module resource:
  - `v0`: `Users`, `AdminUsers`, `AuditLogs`
  - `v1`: `Profiles`, `ExternalSources`, `LegalDocuments`, `DocumentArtifacts` (và mở rộng additive cho `v2`–`v6`).
- Mỗi operation bắt buộc có: `operationId` (`camelCase` động từ + danh từ, duy nhất), `summary`, `description`, `tags`, `security` (hoặc `[]` / optional cho endpoint public), và **tối thiểu một response `4xx` (`400`/`401`/`404`/`422`)**.
- Tái sử dụng triệt để `components`: `schemas`, `parameters`, `responses`, `headers`, `securitySchemes` (`cookieAuth` + `bearerAuth`).
- **Quy chuẩn OpenAPI 3.1.0 (JSON Schema 2020-12)**:
  - Dùng `type: ["string", "null"]` cho trường nullable — **tuyệt đối không dùng** `nullable: true` của OpenAPI 3.0.
  - Mọi input schema (`*Create`, `*Update`) phải đặt `additionalProperties: false` (chống mass-assignment).
  - Trường chỉ đọc (`id`, `version`, `created_at`, `updated_at`) đánh dấu `readOnly: true`.

## 04.3 Lint & Cú pháp YAML (MUST)
- `cd backend-api && bun run lint:spec` (dùng Spectral ruleset) phải pass trước khi merge.
- **Lưu ý cú pháp YAML**: Chuỗi description có dấu hai chấm kèm khoảng trắng (`: `, ví dụ `` `is_active: false` ``) phải đặt trong dấu ngoặc kép `"..."` hoặc block scalar `|` để không bị lỗi parser.
