# Thiết kế Cơ sở Dữ liệu & Lưu trữ — LexImpact (Version 0 + Version 1)

Tài liệu này trình bày kiến trúc lưu trữ hai tầng (**PostgreSQL 16** cho dữ liệu nghiệp vụ bền vững và **Redis / RAM fallback** cho trạng thái xác thực & cache có TTL) ở phạm vi **v0 + v1**, đối chiếu trực tiếp với [SRS v1.1](../api-design/system-specification.md), [versioning.md](../api-design/versioning.md), [open-api.yaml](../api-design/open-api.yaml) và DDL tại [database.sql](./database.sql).

---

## 1. Phân tách Tầng Lưu trữ: PostgreSQL vs. Redis (Fallback RAM)

Hệ thống tách triệt để dữ liệu **bền vững (persistent)** khỏi dữ liệu **xác thực/trạng thái ngắn hạn (ephemeral)**:

| Tầng lưu trữ | Dữ liệu nắm giữ | Lý do & Cơ chế |
|---|---|---|
| **PostgreSQL 16** (8 bảng — [database.sql](./database.sql)) | • **v0 (4 bảng)**: `"user"`, `account` *(tối giản cho Argon2id hash)*, `user_roles`, `audit_logs`.<br/>• **v1 (4 bảng)**: `profiles`, `external_sources`, `legal_documents`, `document_artifacts`. | Đảm bảo toàn vẹn tham chiếu ACID, khóa ngoại cho người tạo/audit, bất biến dữ liệu gốc và tìm kiếm toàn văn tiếng Việt. **Không chứa bảng `session`, `verification`, `rate_limit` hay `idempotency_keys`.** |
| **Redis** *(fallback sang **RAM in-memory** khi chưa cấu hình `REDIS_URL`)* | • Phiên đăng nhập & Bearer token (`session`)<br/>• Mã xác minh ngắn hạn (`verification` / OTP)<br/>• Bộ đếm giới hạn tần suất (`rate_limit`)<br/>• Khóa chống tạo trùng (`idempotency_keys`, TTL 24h) | Truy xuất O(1) độ trễ thấp, tự động hết hạn bằng TTL native (`EX`), không tạo tải đọc/ghi lên PostgreSQL ở mỗi HTTP request. Tích hợp trực tiếp với **Better Auth `secondaryStorage`** (`storeSessionInDatabase: false`). |
| **FileStorage** (Local Disk / S3-compatible) | Tệp nhị phân gốc (`ORIGINAL_HTML`, `ORIGINAL_PDF`, `ORIGINAL_DOCX`) | Tách binary lớn khỏi DB quan hệ; DB chỉ giữ `storage_uri` và `checksum_sha256`. |

> [!NOTE]
> **Vì sao `"user"` và `account` tối giản vẫn nằm trên PostgreSQL?**
> Redis/RAM là vùng nhớ khả biến (*volatile*): khi restart/flush, mất session chỉ khiến người dùng đăng nhập lại, còn danh tính tài khoản (`"user"`), vai trò (`user_roles`) và mật khẩu băm Argon2id (`account` — yêu cầu cấu trúc của Better Auth khi bật `emailAndPassword`) phải tồn tại bền vững để không mất tài khoản và giữ toàn vẹn khóa ngoại cho `audit_logs`, `profiles`, `legal_documents` và `workspaces` về sau. Bảng `account` đã lược bỏ hoàn toàn các cột token tạm thời (`access_token`, `refresh_token`, `id_token`).

### Quy ước Keyspace trên Redis (và `InMemoryTTLStore` Fallback)

| Key Pattern | TTL mặc định | Cơ chế sử dụng |
|---|---|---|
| `better-auth:session:<token>` | `7 ngày` (trượt `updateAge` 24h) | Lưu payload `{ session, user }`; xóa key ngay khi `sign-out` hoặc khóa tài khoản (`SUSPENDED`). |
| `better-auth:active-sessions:<user_id>` | `7 ngày` | Danh sách token đang hoạt động của user để thu hồi hàng loạt khi Admin chuyển `user_status = SUSPENDED`. |
| `better-auth:verification:<identifier>` | `15 phút` – `24 giờ` | Token xác minh email / đặt lại mật khẩu tạm thời. |
| `better-auth:rate-limit:<ip>:<route>` | `60 giây` | Bộ đếm cửa sổ trượt (`/sign-in/email`: 5/phút, `/sign-up/email`: 3/phút, chung: 100/phút). |
| `leximpact:idempotency:<actor_id>:<uuid>` | `24 giờ` | Cache `{ request_hash, status, headers, body }` cho header `Idempotency-Key`. |

Khi biến môi trường `REDIS_URL` chưa được thiết lập (môi trường local/dev/test), adapter `createEphemeralStore(config)` tự động khởi tạo `InMemoryTTLStore` (dùng `Map<string, { value, expiresAt }>` trong RAM) cài đặt chung interface `SecondaryStorage` (`get`, `set(key, val, ttl)`, `delete`).

---

## 2. Sơ đồ ERD PostgreSQL (`v0 + v1` — 8 bảng bền vững)

```mermaid
erDiagram
    USER ||--o{ ACCOUNT : "has_credential"
    USER ||--o{ USER_ROLES : "assigned"
    USER ||--o{ AUDIT_LOGS : "performs"
    USER ||--o{ PROFILES : "creates"
    USER ||--o{ LEGAL_DOCUMENTS : "creates_updates"
    USER ||--o{ DOCUMENT_ARTIFACTS : "uploads"

    PROFILES ||--o{ LEGAL_DOCUMENTS : "contains"
    LEGAL_DOCUMENTS ||--o{ DOCUMENT_ARTIFACTS : "has"
    EXTERNAL_SOURCES ||--o{ DOCUMENT_ARTIFACTS : "provides"

    USER {
        uuid id PK
        text name
        text email UK
        boolean email_verified
        text user_status "ACTIVE | SUSPENDED"
        timestamptz created_at
    }
    ACCOUNT {
        uuid id PK
        uuid user_id FK
        text provider_id "credential"
        text account_id
        text password "Argon2id hash"
    }
    USER_ROLES {
        uuid user_id PK,FK
        text role PK "PUBLIC_READER | LEGAL_PROFESSIONAL | CURATOR | ADMIN"
        uuid assigned_by FK
        timestamptz assigned_at
    }
    AUDIT_LOGS {
        uuid id PK
        uuid actor_id FK
        text action
        text target_type
        uuid target_id
        text result "SUCCESS | FAILURE | DENIED"
        jsonb before_state
        jsonb after_state
        inet ip_address
        text request_id
        timestamptz created_at
    }
    PROFILES {
        uuid id PK
        text name
        text slug UK
        text profile_type "NATIONAL_LAW | LEGAL_DOMAIN | ORGANIZATION_POLICY"
        text visibility "PUBLIC | PRIVATE"
        text status "ACTIVE | ARCHIVED"
        timestamptz deleted_at
    }
    EXTERNAL_SOURCES {
        uuid id PK
        text source_name
        text source_url
        text source_type
        boolean is_active
    }
    LEGAL_DOCUMENTS {
        uuid id PK
        uuid profile_id FK
        text document_number
        text document_type
        text title
        text issuer
        date signing_date
        date promulgation_date
        date publication_date
        text document_authenticity_status
        text data_status
        integer version
        tsvector search_vector
        timestamptz deleted_at
    }
    DOCUMENT_ARTIFACTS {
        uuid id PK
        uuid document_id FK
        uuid source_id FK
        text artifact_type
        text original_filename
        text mime_type
        bigint size_bytes
        text storage_uri UK
        char checksum_sha256
        text parser_version
        boolean verified
    }
```

---

## 3. Chi tiết Thực thể & Ràng buộc Dữ liệu

### 3.1. Nhóm bảng `v0` — Danh tính Bền vững, RBAC & Audit (4 bảng)

| Bảng | Vai trò | Khóa & Ràng buộc nổi bật |
|---|---|---|
| `"user"` | Danh tính tài khoản định danh lõi | `email` chuẩn hóa `lower(btrim(email))` + `UNIQUE`; tách cột `user_status` (`ACTIVE \| SUSPENDED`) khỏi trạng thái đăng nhập (SRS §9.7). |
| `account` | Lưu bền vững Argon2id password hash cho Better Auth `emailAndPassword` | `UNIQUE(provider_id, account_id)`; `user_id ON DELETE CASCADE`. Không chứa cột token tạm thời; có thể lược bỏ nếu dùng External IdP hoàn toàn. |
| `user_roles` | Phân quyền RBAC nhiều vai trò trên một tài khoản | PK phức hợp `(user_id, role)`; `CHECK` giới hạn 4 vai trò chuẩn (`PUBLIC_READER`, `LEGAL_PROFESSIONAL`, `CURATOR`, `ADMIN`); lưu vết `assigned_by`, `assigned_at`. |
| `audit_logs` | Nhật ký kiểm toán bất biến (`BR-020`, `NFR-016`) | Trigger `trg_audit_logs_immutable` chặn hoàn toàn `UPDATE`/`DELETE` (mã lỗi PostgreSQL `42501`); lưu `before_state` & `after_state` dạng `jsonb`, `ip_address` kiểu `inet` và `request_id`. |

### 3.2. Nhóm bảng `v1` — Public Legal Repository (4 bảng)

| Bảng | Vai trò | Khóa & Ràng buộc nổi bật |
|---|---|---|
| `profiles` | **Phạm vi tập hợp văn bản lớn nhất và độc lập** (tương tự `Collection` / singleton container cấp hệ thống — SRS §9.1, `BR-007`) | Partial unique index `profiles_slug_uq` trên `(slug) WHERE deleted_at IS NULL` (duy nhất toàn hệ thống); cột `visibility` (`PUBLIC \| PRIVATE`) bắt buộc kiểm tra ở backend. |
| `external_sources` | Danh mục nguồn dữ liệu được phép khai thác (SRS §15.7) | Lưu `source_url`, `source_type`, `license_terms`, `usage_scope` và cờ `is_active`. |
| `legal_documents` | Văn bản pháp luật độc lập (SRS §9.2) | • **Khóa tự nhiên tổ hợp** (Partial Unique Index): `(profile_id, document_type, lower(btrim(document_number)), lower(btrim(issuer)), coalesce(promulgation_date, '0001-01-01')) WHERE deleted_at IS NULL` — không dùng riêng `document_number`.<br/>• `version integer >= 1` cho `ETag` / `If-Match`.<br/>• `search_vector` (`tsvector GENERATED ALWAYS ... STORED`) cho tìm kiếm toàn văn tiếng Việt. |
| `document_artifacts` | Biểu diễn tệp gốc & tệp trích xuất của văn bản (`BR-003`, `BR-004`) | • `UNIQUE(document_id, artifact_type, checksum_sha256)` chống upload trùng.<br/>• `checksum_sha256` kiểm định đúng 64 ký tự hex.<br/>• Trigger `trg_document_artifacts_immutable` cấm xóa hoặc thay đổi `storage_uri`, `checksum_sha256`, `size_bytes`, `mime_type`, `artifact_type` đối với nhóm `ORIGINAL_*`. |

---

## 4. Chiến lược Chỉ mục & Tìm kiếm Tiếng Việt (`NFR-011`, `NFR-012`)

[database.sql](./database.sql) sử dụng 3 extension chuẩn của PostgreSQL (`pgcrypto`, `unaccent`, `pg_trgm`):

1. **Hàm chuẩn hóa `public.immutable_unaccent(text)`**: Bọc `public.unaccent('public.unaccent', input)` với thuộc tính `IMMUTABLE PARALLEL SAFE` để dùng được trong cột `GENERATED ALWAYS` và expression index.
2. **Full-Text Search có trọng số (`legal_documents_search_vector_gin_idx`)**: Trọng số `A` (`document_number`, `title`), `B` (`issuer`), `C` (`search_text`) bằng cấu hình `'simple'` + `immutable_unaccent()` giúp khớp cả từ khóa tiếng Việt có dấu và không dấu.
3. **Tìm kiếm mờ (`legal_documents_title_trgm_gin_idx`) & Khớp chính xác số hiệu (`legal_documents_number_lower_idx`)**: Kết hợp GIN Trigram cho `ILIKE` trên tiêu đề không dấu và B-tree trên `lower(document_number)`.
4. **Chỉ mục Phân trang & Bộ lọc kết hợp**: `legal_documents_profile_status_prom_idx (profile_id, data_status, promulgation_date DESC, id ASC) WHERE deleted_at IS NULL` phục vụ truy vấn mặc định kèm khóa phụ ổn định `id`.

---

## 5. Cơ chế Toàn vẹn, Bất biến & Kiểm soát Xung đột

| Cơ chế | Cách hiện thực | Lý do thiết kế |
|---|---|---|
| **Chính sách khóa ngoại (`RESTRICT` vs `CASCADE` vs `SET NULL`)** | • `legal_documents → profiles`: **`ON DELETE RESTRICT`**.<br/>• `account / user_roles → "user"`, `document_artifacts → legal_documents`: **`ON DELETE CASCADE`**.<br/>• `audit_logs.actor_id`, `created_by`, `source_id`: **`ON DELETE SET NULL`**. | Ngăn xóa nhầm dây chuyền kho văn bản pháp luật khi xóa Profile, đồng thời bảo toàn trọn vẹn lịch sử `audit_logs`. |
| **Optimistic Concurrency Control (OCC)** | Cột `legal_documents.version` cập nhật nguyên tử: `WHERE id = $1 AND version = $2` | Khớp 1-1 với Weak `ETag: W/"<version>"` và `If-Match` (`412` nếu 0 dòng thay đổi). |
| **Bất biến dữ liệu nguồn & Audit** | Trigger `trg_audit_logs_immutable` và `trg_document_artifacts_immutable` | Thực thi `BP-01`, `BR-004`, `BR-020` ngay tại tầng DB (defense-in-depth). |
| **Thu hồi phiên tức thì** | Xóa key `better-auth:session:<token>` trên **Redis / RAM** khi `sign-out` hoặc khóa tài khoản (`SUSPENDED`) | Hiệu lực tức thì với độ trễ O(1), không tạo khóa/ghi trên PostgreSQL. |

---

## 6. Sẵn sàng Mở rộng Additive cho `v2` → `v6`

| Phiên bản tương lai | Các bảng mới sẽ bổ sung trên PostgreSQL | Điểm gắn kết vào schema `v0 + v1` |
|---|---|---|
| **v2** (Cấu trúc & Hiệu lực) | `provisions`, `parse_jobs`, `ingestion_logs`, `effect_events`, `effect_event_targets` | Tham chiếu `legal_documents(id)` và `document_artifacts(id)`; cột `artifact_type`, `parser_version`, `data_status` và vai trò `CURATOR` đã sẵn sàng. |
| **v3** (Quan hệ pháp lý) | `relation_types`, `legal_relations` | Tham chiếu `legal_documents(id)`, `provisions(id)` và `"user"(id)`. |
| **v4** (Workspace & Collection) | `workspaces`, `workspace_members`, `collections`, `collection_items`, `collection_sequences`, `collection_sequence_items`, `resource_documents` | `workspaces.owner_user_id UNIQUE` tham chiếu `"user"(id)`; `collection_items` tham chiếu `legal_documents(id)` không nhân bản dữ liệu (`BR-008`). |
| **v5** (Dự thảo & Review) | `draft_documents`, `draft_versions`, `draft_provisions`, `draft_branches`, `comments`, `draft_suggestions`, `reviews`, `export_jobs` | Tham chiếu `workspaces(id)`, `legal_documents(id)` và `"user"(id)`. |
| **v6** (Tác động & AI) | `proposed_changes`, `proposed_change_targets`, `impact_analyses`, `impact_analysis_items`, `ai_jobs`, `ai_suggestions` | Tham chiếu `draft_provisions(id)`, `provisions(id)` và `legal_documents(id)`. |
