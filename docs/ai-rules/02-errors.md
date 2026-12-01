# 02 — Error response (RFC 9457 Problem Details)

## 02.1 Định dạng (MUST)
Mọi lỗi 4xx/5xx trên `/api/v1/*` (và `/healthz`, `/readyz`) trả `Content-Type: application/problem+json`:

```json
{
  "type": "https://leximpact.example/problems/validation-error",
  "title": "Validation failed",
  "status": 422,
  "detail": "Request body không hợp lệ.",
  "instance": "/api/v1/users/me",
  "code": "VALIDATION_ERROR",
  "request_id": "0195c8e2-4f10-7a3b-9c2d-000000000001",
  "errors": [
    { "field": "roles", "code": "INVALID", "message": "Unexpected property" }
  ]
}
```

| Field | Bắt buộc | Ý nghĩa |
|---|---|---|
| `type` | ✓ | URI ổn định mô tả loại lỗi (`https://leximpact.example/problems/<kebab-code>`) |
| `title` | ✓ | Tóm tắt ngắn, không đổi giữa các lần lỗi cùng loại |
| `status` | ✓ | Trùng HTTP status thực tế |
| `detail` | ✓ | Giải thích cụ thể cho lần lỗi này |
| `instance` | ✓ | Path của request |
| `code` | ✓ | Mã máy đọc, `UPPER_SNAKE_CASE`, ổn định (client switch theo `code`) |
| `request_id` | ✓ | Trùng header `X-Request-Id` |
| `errors` | khi validation | Danh sách lỗi chi tiết theo từng field (`{ field, code, message }`) |

## 02.2 Danh mục mã lỗi chuẩn (MUST dùng lại, SHOULD bổ sung khi thêm mới)
| status | code | Khi nào |
|---|---|---|
| `400` | `MALFORMED_REQUEST` | JSON hỏng cú pháp |
| `400` | `INVALID_QUERY_PARAMETER` | `page`/`page_size`/`sort`/`fields` hoặc path UUID sai |
| `401` | `UNAUTHENTICATED` | Thiếu/sai/hết hạn phiên trên Redis/RAM hoặc tài khoản bị `SUSPENDED` |
| `403` | `FORBIDDEN` | Thiếu vai trò RBAC (`ADMIN`, `CURATOR`...) hoặc thiếu quyền Workspace |
| `404` | `RESOURCE_NOT_FOUND` | Không tồn tại hoặc thuộc Profile `PRIVATE` / Workspace khác |
| `409` | `DUPLICATE_RESOURCE` | Trùng khóa nghiệp vụ (`slug`, khóa tự nhiên văn bản, `checksum_sha256` artifact) |
| `409` | `INVALID_STATE_TRANSITION` | Chuyển `data_status` / trạng thái dự thảo không hợp lệ |
| `409` | `RESOURCE_IN_USE` | Xóa tài nguyên đang được tham chiếu |
| `409` | `CANNOT_REMOVE_LAST_ADMIN` | Cố tước quyền hoặc tạm khóa quản trị viên hoạt động cuối cùng |
| `409` | `IDEMPOTENCY_KEY_REUSED` | Cùng `Idempotency-Key` nhưng khác nội dung body |
| `412` | `PRECONDITION_FAILED` | `If-Match` lệch với `ETag` hiện tại |
| `413` | `PAYLOAD_TOO_LARGE` | File upload vượt quá 20 MB |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` sai hoặc Magic Bytes không khớp |
| `422` | `VALIDATION_ERROR` | Vi phạm schema (`additionalProperties: false`) hoặc business rule |
| `428` | `PRECONDITION_REQUIRED` | Thiếu `If-Match` trên endpoint bắt buộc OCC |
| `429` | `RATE_LIMITED` | Vượt rate limit |
| `500` | `INTERNAL_ERROR` | Lỗi không lường trước |
| `503` | `SERVICE_UNAVAILABLE` | PostgreSQL hoặc EphemeralStore (Redis/RAM) chưa sẵn sàng |

## 02.3 Quy tắc triển khai (MUST)
- Dùng duy nhất `ProblemError` tại [`backend-api/src/lib/problem.ts`](../../backend-api/src/lib/problem.ts); tầng service throw `ProblemError`, **tầng route không tự build JSON lỗi**.
- `onError` toàn cục trong [`backend-api/src/app.ts`](../../backend-api/src/app.ts) map:
  - `ProblemError` → giữ nguyên status/code/headers.
  - `VALIDATION` → lỗi `params`/`query` (hoặc request không có body) ⇒ `400 INVALID_QUERY_PARAMETER`; lỗi `body` ⇒ `422 VALIDATION_ERROR`.
  - `PARSE` ⇒ `400 MALFORMED_REQUEST`.
  - `NOT_FOUND` ⇒ `404 RESOURCE_NOT_FOUND`.
  - Lỗi khác ⇒ `500 INTERNAL_ERROR`, log stack server-side qua `logger.ts`, **không lộ stack trace / SQL**.
- Toàn bộ endpoint dưới `/api/v1/*` (bao gồm `/api/v1/auth/*`) trả lỗi theo chuẩn **RFC 9457** (`application/problem+json`).
