# 11 — Business rules nghiệp vụ pháp lý (Theo SRS v1.1 & Versioning v0–v6)

> Nguồn chuẩn mực: [`docs/api-design/system-specification.md`](../api-design/system-specification.md) và [`docs/api-design/versioning.md`](../api-design/versioning.md).

---

## 11.1 Phạm vi & Nguyên tắc Thiết kế Cốt lõi (`BP-01` → `BP-08`)
- Hệ thống quản lý, tra cứu, soạn thảo dự thảo và phân tích tác động văn bản pháp luật (khởi đầu với hệ thống pháp luật Việt Nam). Không phát hành văn bản thay cơ quan có thẩm quyền và không thay thế chức năng ký số/phê duyệt pháp lý chính thức.
- **`BP-01` (Official Document Immutability)**: Văn bản chính thức đã công khai/xác minh và tệp artifact gốc (`ORIGINAL_*`) **không được sửa đổi nội dung trực tiếp**. Mọi sửa đổi pháp lý biểu diễn bằng văn bản/sự kiện độc lập (`BP-02`).
- **`BP-05` (Workspace Isolation)** & **`BR-010`**: Workspace mặc định là `private`; dữ liệu riêng chỉ truy cập theo quyền thành viên.
- **`BP-07` & `BR-017` (Provenance Separation)**: Phân biệt rạch ròi dữ liệu chính thức (`OFFICIAL_VERIFIED`), dữ liệu người dùng nhập (`USER_UPLOADED`/`USER_GENERATED`) và dữ liệu AI đề xuất (`AI_GENERATED`, luôn khởi tạo `PROPOSED`).
- **`BP-08` (No Silent Consolidation)**: Bản hợp nhất (`CONSOLIDATED_VIEW`) do hệ thống tạo không được thay thế bản gốc và luôn phải gắn nhãn + dẫn nguồn.

---

## 11.2 Xác thực, RBAC & Kiểm toán (`1.0` — MUST)
- **Tách dữ liệu bền vững vs. dữ liệu phiên**:
  - PostgreSQL chỉ giữ `users` (kèm `password_hash` Argon2id), `user_roles`, `audit_logs` — tuyệt đối không tạo bảng `account`, `session` hay `verification` và không lưu bất kỳ cột token nào trong DB.
  - Toàn bộ session/bearer token, rate limit và idempotency key (24h) lưu trên **Redis** (tự fallback sang **RAM in-memory** khi chưa bật Redis).
- **4 vai trò hệ thống**: `PUBLIC_READER` (mặc định khi đăng ký), `LEGAL_PROFESSIONAL`, `CURATOR`, `ADMIN`.
- **Bảo vệ quản trị viên & Thu hồi tức thì**:
  - Không thể tước quyền hoặc tạm khóa `ADMIN` hoạt động cuối cùng (`409 CANNOT_REMOVE_LAST_ADMIN`).
  - Khi chuyển `user_status = SUSPENDED`, toàn bộ phiên của user trên Redis/RAM bị thu hồi ngay lập tức (`401`).
- **Audit Log bất biến (`BR-020`)**: Mọi thao tác đăng ký, đổi hồ sơ, phân quyền/khóa tài khoản, từ chối quyền (`DENIED`) ghi vào `audit_logs`; DB bảo vệ bằng trigger cấm `UPDATE`/`DELETE`.

---

## 11.3 Public Legal Repository, Profile & Artifact (`v1` — MUST)
- **Profile độc lập (không có `Jurisdiction`)**: `Profile` là phạm vi quản lý lớn nhất cấp hệ thống, hoạt động tương tự một `Collection`/container với `slug` duy nhất toàn hệ thống và `visibility` (`PUBLIC` | `PRIVATE`). Quyền xem Profile `PRIVATE` phải kiểm tra tại backend (trả `404` cho người không có quyền).
- **Khóa tự nhiên tổ hợp của `LegalDocument` (SRS §9.2)**: Không dùng riêng `document_number` làm khóa duy nhất; xét duy nhất theo `(profile_id, document_type, lower(btrim(document_number)), lower(btrim(issuer)), coalesce(promulgation_date, '0001-01-01'))` trên các bản ghi chưa xóa mềm.
- **Tách trạng thái dữ liệu khỏi hiệu lực pháp lý (`BR-005`)**: `data_status ∈ {IMPORTED, PENDING_VERIFICATION, VERIFIED, PUBLISHED, ARCHIVED}` độc lập với hiệu lực pháp lý.
- **Artifact bất biến (`BR-003`, `BR-004`)**:
  - Hỗ trợ `ORIGINAL_HTML`, `ORIGINAL_PDF`, `ORIGINAL_DOCX` (≤ 20 MB), xác thực bằng **Magic Bytes** thực tế, tính `checksum_sha256` chống trùng trong cùng `(document_id, artifact_type, checksum_sha256)`.
  - Tệp `ORIGINAL_*` được bảo vệ bởi trigger PostgreSQL cấm xóa hoặc sửa trường nhận diện nhị phân sau khi lưu.

---

## 11.4 Cấu trúc Điều khoản & Đánh số Văn bản Pháp luật Việt Nam (`v2`+)
- Cấp bậc `Provision`: `PART` / `CHAPTER` (Chương, số La Mã `I, II...`) → `SECTION` (Mục, `1, 2...` reset theo Chương) → `SUBSECTION` → `ARTICLE` (Điều, `1, 2, 3...` liên tục toàn văn bản) → `CLAUSE` (Khoản, `1, 2, 3...` reset theo Điều) → `POINT` (Điểm, bảng chữ cái tiếng Việt `a, b, c, d, đ, e, g, h, i, k, l, m, n, o, p, q, r, s, t, u, v, x, y` — có `đ`, không có `f, j, w, z`, reset theo Khoản) và `APPENDIX`/`TABLE`/`FORM`.
- Quan hệ cha-con bắt buộc cho lõi điều khoản: `SECTION` nằm trong `CHAPTER`; `CLAUSE` bắt buộc trong `ARTICLE`; `POINT` bắt buộc trong `CLAUSE`.
- `path` chuẩn hóa ASCII: `dieu-6/khoan-4/diem-a`; trích dẫn chuẩn: `điểm a khoản 4 Điều 6 Nghị định 168/2024/NĐ-CP`.
- Không dùng số điều làm khóa chính (vì có Điều 1a, 1b hoặc đánh số lại).

---

## 11.5 Bất biến Nghiệp vụ Mở rộng (`v2` → `v6`)
- **Hiệu lực 2 trục thời gian (`v2`, SRS §11.1)**: Quản lý cả `Valid Time` (hiệu lực thực tế) và `Transaction Time` (thời điểm hệ thống ghi nhận) ở cấp toàn văn và từng `Provision`. Nếu thiếu dữ liệu ⇒ trả `INSUFFICIENT_DATA`, **không suy đoán** (`BR-019`).
- **Taxonomy Quan hệ Pháp lý (`v3`, SRS §10)**: Mọi `LegalRelation` dùng mã chuẩn (`AMENDS`, `SUPPLEMENTS`, `REPLACES`, `REPEALS`, `CITES`, `GUIDES`, ...) kèm `assertion_source` và `verification_status`.
- **Workspace & Collection (`v4`, `BR-008`, `BR-011`)**: Mỗi `Legal Professional` sở hữu tối đa 1 `Workspace` private; `CollectionItem` chỉ **tham chiếu** văn bản chính thức (không sao chép nội dung gốc).
- **Dự thảo & Phiên bản (`v5`, `BR-014`, `BR-015`)**: `DraftVersion` bất biến; khôi phục phiên bản cũ phải tạo `DraftVersion` mới, không xóa lịch sử; cộng tác viên gửi `DraftSuggestion` không ghi đè nội dung chính.
- **Thay đổi Dự kiến, Tác động & AI (`v6`, `BR-016`, `BR-018`, `UR-10`)**:
  - `ProposedChange` phân biệt với `LegalRelation` chính thức.
  - Phân tích tác động 3 cấp (`DIRECT`, `REVERSE_REFERENCE`, `TRANSITIVE`); kết quả gián tiếp chỉ mang tính danh sách rà soát.
  - `AI Service` không được gửi tài liệu `PRIVATE` trái phép và mọi `AISuggestion` phải có dẫn chứng + `model_version`, khởi tạo ở trạng thái `PROPOSED` chờ người có thẩm quyền duyệt.
