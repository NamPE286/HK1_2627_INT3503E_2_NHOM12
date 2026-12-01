# 03 — Collections: pagination, filtering, sorting, fields

## 03.1 Pagination (MUST cho mọi collection)
- Chiến lược mặc định: **offset theo trang** (`page >= 1`, `page_size` mặc định `20`, tối đa `100`) qua `PageQuery` trong [`backend-api/src/lib/pagination.ts`](../../backend-api/src/lib/pagination.ts).
- Response chuẩn:
```json
{
  "data": [ ... ],
  "pagination": { "page": 1, "page_size": 20, "total_items": 42, "total_pages": 3 }
}
```
- Header `Link` chuẩn **RFC 8288** với `rel="first" | "last" | "prev" | "next"` (SHOULD).
- `page_size > 100`, `page < 1`, hoặc không phải số ⇒ `400 INVALID_QUERY_PARAMETER`.
- Trang vượt quá `total_pages` ⇒ `200` với `data: []` (không trả `404`).

## 03.2 Filtering (MUST cho field chính)
- Bằng nhau: `?role=PUBLIC_READER&user_status=ACTIVE`, `?document_type=NGHI_DINH&data_status=PUBLISHED`.
- Khoảng thời gian: hậu tố `_after` / `_before`: `?created_after=2026-12-01T00:00:00Z`, `?promulgated_after=2024-01-01`.
- Tìm kiếm tiếng Việt (`q`): dùng `public.immutable_unaccent()` + cột sinh `tsvector` (`GIN`) kết hợp `pg_trgm` (`GIN`) trên PostgreSQL để hỗ trợ cả có dấu và không dấu (`NFR-011`). Với `ILIKE` thông thường phải escape `%`, `_`, `\`.
- Giá trị enum không hợp lệ ⇒ `400 INVALID_QUERY_PARAMETER`.

## 03.3 Sorting (MUST)
- `?sort=field1,-field2` (dấu `-` = giảm dần), kiểm tra qua `parseSort()` theo whitelist khai báo trong OpenAPI.
- Mặc định ghi rõ trong spec (vd `/admin/users` & `/admin/audit-logs`: `-created_at`; `/legal-documents`: `-promulgation_date`). Field ngoài whitelist ⇒ `400 INVALID_QUERY_PARAMETER`.
- **Tie-breaker bắt buộc**: Luôn thêm cột `id` (`asc(id)` hoặc `desc(id)`) làm khóa phụ cuối cùng trong `orderBy` để thứ tự phân trang không bị nhảy khi nhiều bản ghi trùng timestamp.

## 03.4 Sparse fieldsets (SHOULD)
- `?fields=id,email,roles` qua `parseFields()` + `pick()` — luôn tự động giữ lại `id`. Field không tồn tại ⇒ `400 INVALID_QUERY_PARAMETER`.

## 03.5 Hiệu năng & Chống N+1 (MUST)
- Mọi filter/sort phổ biến phải có index tương ứng trong migration SQL (`backend-api/drizzle/`).
- Thực thi truy vấn lấy dữ liệu trang và truy vấn đếm tổng `count()` song song bằng `Promise.all(...)`.
- **Cấm N+1 Query**: Khi tải dữ liệu liên kết theo trang (ví dụ `user_roles` của danh sách `admin/users`), bắt buộc gom danh sách ID và query 1 lần bằng `inArray(...)` rồi map vào kết quả (xem `loadRolesMap` trong [`admin-users/service.ts`](../../backend-api/src/modules/admin-users/service.ts)).
