# 00 — Quy trình làm việc

## 00.1 Design-first & Additive Delivery (MUST)
1. Mọi thay đổi API bắt đầu bằng việc sửa [`docs/api-design/open-api.yaml`](../api-design/open-api.yaml) (path, schema, ví dụ, lỗi) đối chiếu với [`docs/api-design/versioning.md`](../api-design/versioning.md) và [`docs/api-design/system-specification.md`](../api-design/system-specification.md).
2. Cập nhật thiết kế DB đồng bộ tại [`docs/architecture/database.sql`](../architecture/database.sql) & [`docs/architecture/database.md`](../architecture/database.md) trước khi sinh migration trong `backend-api/drizzle/`.
3. Lint spec (`bun run lint:spec`) phải pass.
4. Implement theo đúng contract; schema TypeBox (`schemas.ts`) đồng bộ tên và ràng buộc với `components.schemas`.
5. Test contract (`backend-api/test/platform.test.ts`) bảo đảm **mọi route `/api/v1/*` runtime đều có trong contract** (không có endpoint ẩn).
6. Mỗi cột mốc version (`v0`, `v1`, ...) khi hoàn thành phải bổ sung:
   - Release note tại `docs/release-notes/<version>.md`.
   - Bộ Postman collection chia theo module folder, trong mỗi module tách rõ `01 - Happy Path` và `02 - Error Cases` tại `backend-api/postman/`.

## 00.2 Phạm vi & Tài nguyên (MUST)
- Chỉ triển khai đúng phạm vi của version mục tiêu trong [`docs/api-design/versioning.md`](../api-design/versioning.md) (strictly additive giữa các version).
- Không tự ý thêm dependency nặng nếu chưa ghi rõ trong [`docs/architecture/techstack.md`](../architecture/techstack.md).
- Dữ liệu xác thực tạm thời (`session`, `bearer` token, `verification`, `rate-limit`, `idempotency`) **phải** đi qua `EphemeralStore` (Redis, fallback RAM), không tạo bảng `session`/`verification` trong PostgreSQL.

## 00.3 Git & Pitfalls kỹ thuật (MUST)
- Nhánh `<tên>/<chủ-đề>`; PR vào `main`, tối thiểu 1 reviewer trong nhóm.
- Conventional Commits; mỗi commit một ý. Không commit `node_modules`, `.env`, `coverage`, tệp upload thực tế.
- **Lưu ý `.gitignore`**: Luôn neo đường dẫn thư mục lưu trữ upload bằng `/storage` (có `/` đầu) — tuyệt đối không ghi `storage` trần kẻo Git bỏ qua nhầm thư mục code `src/storage/`.
- **Lưu ý YAML**: Mọi chuỗi mô tả/scalar trong `open-api.yaml` có chứa `: ` (ví dụ `` `is_active: false` ``) bắt buộc phải bọc trong dấu ngoặc kép `"..."` để tránh `ScannerError`.

## 00.4 Bằng chứng & Báo cáo trung thực (MUST)
- Mỗi hạng mục "đã xong" phải đi kèm đầu ra kiểm chứng thực tế (`bun test`, `tsc --noEmit`, Postman/Newman, hoặc curl/DB thật).
- Phân biệt rạch ròi giữa **kiểm tra tĩnh** (import, syntax, OpenAPI/SQL parity) và **kiểm tra runtime** (`bun test`, `tsc`, `newman`). Nếu môi trường thiếu tool (vd chưa cài `bun`), báo cáo trung thực phần chưa chạy được, không suy đoán pass.

## 00.5 Cách AI agent làm việc (MUST)
- Đọc toàn bộ `docs/ai-rules/` và `docs/README.md` trước khi triển khai.
- Không bịa dữ liệu pháp lý (số hiệu văn bản, mức phạt). Dữ liệu mẫu phải ghi rõ nguồn (vd `vbpl.vn`) hoặc gắn cờ mẫu.
- Khi có thay đổi mô hình nghiệp vụ/kiến trúc (như bỏ thực thể hoặc đổi cơ chế lưu trữ), cập nhật đồng bộ từ SRS → Versioning → OpenAPI → Database → Tech Stack → AI Rules.
