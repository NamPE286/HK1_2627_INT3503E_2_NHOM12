# 01 — Thiết kế API (resource, naming, methods, status codes)

## 01.1 Resource-oriented (MUST)
- URL định danh **tài nguyên (danh từ)**; HTTP method diễn đạt **hành động**. Không có động từ trong path.
  - ✗ `POST /createDocument`, `GET /getDocuments`, `POST /profiles/1/delete`
  - ✓ `POST /profiles/{profile_id}/legal-documents`, `GET /legal-documents`, `DELETE /profiles/{profile_id}`
- Tìm kiếm là **filter trên collection**: `GET /legal-documents?q=...`, `GET /provisions?q=...`, không tạo `/search-*`.
- Tác vụ nền nặng mô hình hóa thành **job sub-resource / resource** trả `202 Accepted` + `Location`:
  - `POST /legal-documents/{document_id}/parse-jobs`
  - `POST /drafts/{draft_id}/exports`
  - `POST /ai-jobs`
- Chuyển trạng thái qua `PATCH` (state machine): `PATCH /legal-documents/{document_id}` với `{"data_status": "PUBLISHED"}`.

## 01.2 Naming (MUST)
| Thành phần | Quy ước | Ví dụ |
|---|---|---|
| Path | lowercase, **kebab-case**, **số nhiều** cho collection | `/legal-documents`, `/external-sources`, `/admin/audit-logs` |
| Path param | `snake_case`, hậu tố `_id` | `{user_id}`, `{profile_id}`, `{document_id}`, `{artifact_id}` |
| Query param | `snake_case` | `?document_type=NGHI_DINH&promulgated_after=2024-01-01` |
| JSON field | `snake_case` | `document_number`, `checksum_sha256`, `user_status` |
| Enum value | `UPPER_SNAKE_CASE` | `PUBLIC_READER`, `OFFICIAL_VERIFIED`, `ORIGINAL_PDF` |
| Thời gian | ISO 8601 UTC (`date-time`), ngày dùng `date` | `2026-12-01T08:00:00Z`, `2024-12-26` |

- Không đuôi file (`.json`) trong URL; dùng `Accept`.
- Current actor dùng `/users/me`. Quản trị hệ thống gom dưới `/admin/*`.
- Prefix version: `/api/v1` (mở rộng additive qua các cột mốc `v0` → `v6`). Health check nằm ngoài version: `/healthz`, `/readyz`.
- **Ngoại lệ có chủ đích**: `/api/auth/*` do Better Auth định nghĩa (`/sign-up/email`, `/sign-in/email`, `/sign-out`, `/get-session`) — nằm ngoài contract `/api/v1`, tài liệu sinh tại `/api/auth/reference`.

## 01.3 Ba dạng endpoint, độ sâu (MUST)
- Collection `/profiles`, item `/profiles/{profile_id}`, sub-resource `/profiles/{profile_id}/legal-documents`.
- Độ sâu tối đa **2 cấp resource** (`/a/{id}/b`). Sâu hơn ⇒ flatten ra cấp 1:
  - `/legal-documents/{document_id}` (item phẳng theo UUID)
  - `/legal-documents/{document_id}/artifacts` (sub-collection) → flatten item thành `/artifacts/{artifact_id}` và `/artifacts/{artifact_id}/content`.

## 01.4 HTTP methods, Idempotency & Elysia Pitfalls (MUST)
| Method | Dùng cho | Safe | Idempotent | Thành công |
|---|---|---|---|---|
| `GET` | đọc | ✓ | ✓ | `200` (+ `ETag` nếu có OCC) |
| `POST` | tạo mới trong collection / job | ✗ | ✗ | **`201`** + `Location` (hoặc **`202`** cho async job) |
| `PUT` | thay thế toàn bộ (vd `/content`) | ✗ | ✓ | `200` |
| `PATCH` | cập nhật một phần (`application/json` & `application/merge-patch+json`) | ✗ | ✗* | `200` |
| `DELETE` | xóa (soft delete nếu có lịch sử) | ✗ | ✓ | **`204`**, gọi lại ⇒ `404` |

- `POST` tạo tài nguyên quan trọng **SHOULD** hỗ trợ header `Idempotency-Key` (UUID). Cùng key + cùng body ⇒ trả lại response đã lưu trong `EphemeralStore` (Redis/RAM, TTL 24h); cùng key + body khác ⇒ `409 IDEMPOTENCY_KEY_REUSED`.
- **Elysia TypeBox Enum Pitfall**: Không dùng `t.UnionEnum` bên trong `t.Optional()` ở schema TypeBox vì Elysia tự gán phần tử đầu tiên làm giá trị default khi client bỏ trống trường đó (gây sửa ngầm trong `PATCH`). Phải dùng helper [`enumString`](../../backend-api/src/lib/enum.ts).

## 01.5 Optimistic concurrency (MUST cho tài nguyên có cạnh tranh ghi)
- `legal-documents` (`v1`) và `drafts/{id}/content` (`v5`) trả Weak `ETag` (`W/"<version>"`); `artifacts/{id}/content` trả Strong `ETag` (`"<sha256>"`).
- `PATCH /legal-documents/{id}` hỗ trợ `If-Match` (lệch ⇒ `412`); `PUT /drafts/{id}/content` **bắt buộc** `If-Match` (thiếu ⇒ `428`, lệch ⇒ `412`).
- `GET` hỗ trợ `If-None-Match` ⇒ `304 Not Modified`.

## 01.6 Status codes (MUST)
| Code | Khi nào |
|---|---|
| `200` | `GET`/`PUT`/`PATCH` thành công có body |
| `201` / `202` | `POST` tạo mới (kèm `Location`) / Job bất đồng bộ được nhận |
| `204` | `DELETE` thành công |
| `304` | `ETag` khớp `If-None-Match` |
| `400` | JSON hỏng (`MALFORMED_REQUEST`), query/path param sai kiểu hoặc field `sort`/`fields` không hợp lệ (`INVALID_QUERY_PARAMETER`) |
| `401` | Thiếu/sai/hết hạn phiên trên Redis/RAM hoặc tài khoản bị `SUSPENDED` — kèm `WWW-Authenticate: Bearer realm="leximpact"` |
| `403` | Đã đăng nhập nhưng thiếu vai trò RBAC (`ADMIN`, `CURATOR`, ...) hoặc thiếu quyền Workspace (`FORBIDDEN`) |
| `404` | Không tồn tại **hoặc** nằm trong Profile `PRIVATE` / Workspace không có quyền (Anti-Enumeration) |
| `409` | Trùng khóa nghiệp vụ (`DUPLICATE_RESOURCE`), sai chuyển trạng thái (`INVALID_STATE_TRANSITION`), tài nguyên đang được dùng (`RESOURCE_IN_USE`), xóa `ADMIN` cuối cùng (`CANNOT_REMOVE_LAST_ADMIN`), trùng `Idempotency-Key` khác body |
| `412` / `428` | Lệch / thiếu `If-Match` |
| `413` | File upload vượt giới hạn (20 MB) |
| `415` | `Content-Type` sai hoặc Magic Bytes của file không khớp định dạng khai báo |
| `422` | JSON hợp lệ nhưng vi phạm schema (`additionalProperties: false`) hoặc business rule |
| `429` | Vượt rate limit — kèm `Retry-After` |
| `500` | Lỗi không lường trước — message trung tính, log chi tiết phía server |
| `503` | DB hoặc Redis/Cache store không sẵn sàng (`/readyz`) |

- **Không bao giờ** trả `200` + `{"success": false}`.

## 01.7 Representation & Headers (MUST)
- Item trả **object trực tiếp**; collection trả `{ "data": [...], "pagination": {...} }`.
- Mọi response trên `/api/v1/*` gắn `X-Request-Id` và `X-Content-Type-Options: nosniff`.
- Mọi endpoint yêu cầu đăng nhập gắn `Cache-Control: private, no-store`.
- Không bao giờ lộ `password`, `storage_uri`, `deleted_at` trong JSON response.
