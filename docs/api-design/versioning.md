# Lộ trình Phân chia Phiên bản Nghiệp vụ & Mở rộng API (v0 → v6)

Tài liệu này xác định lộ trình phát triển gia tăng (**incremental, strictly additive**) cho nền tảng **LexImpact** dựa trên toàn bộ phạm vi yêu cầu của [System Specification Requirements (SRS v1.1)](./system-specification.md) và quy ước thiết kế tài nguyên REST trong [API Design Rules](../ai-rules/01-api-design.md).

---

## 1. Nguyên tắc Phân chia Phiên bản & Chiến lược Additive

### 1.1. Phân biệt Phiên bản Sản phẩm (`v0` – `v6`) và URI Major Version (`/api/v1`)

- **Phiên bản phát hành (`v0` → `v6`)**: Là các cột mốc mở khóa năng lực nghiệp vụ theo từng tầng phụ thuộc từ hạ tầng xác thực/phân quyền → kho văn bản công khai → cấu trúc/hiệu lực → đồ thị quan hệ → workspace/collection → trình soạn thảo/review dự thảo → phân tích tác động & AI.
- **Chiến lược tương thích ngược (Strictly Additive)**: Mỗi phiên bản kế tiếp **chỉ thêm** tài nguyên (resources), endpoints, trường dữ liệu tùy chọn (optional fields) hoặc giá trị enum mới — **không xóa, không đổi tên, không phá vỡ hợp đồng (contract)** của phiên bản trước. Do đó, toàn bộ lộ trình `v0` → `v6` có thể phục vụ liên tục dưới cùng tiền tố `/api/v1` (tăng phiên bản SemVer minor trong OpenAPI), và chỉ tách sang `/api/v2` khi có thay đổi phá vỡ hợp đồng (*breaking change*).
- **Quy ước thiết kế URL**: Danh từ số nhiều dạng `kebab-case`, độ sâu lồng nhau tối đa 2 cấp (`/a/{id}/b`, thao tác item phẳng hóa thành `/b/{b_id}`), không chứa động từ trong path (ngoại trừ cụm `/api/auth/*` do Better Auth quản lý). Tác vụ nền nặng dùng mô hình Job bất đồng bộ (`202 Accepted` + polling `GET .../jobs/{job_id}`).

```mermaid
flowchart LR
    V0["v0: Auth, RBAC & Audit"] --> V1["v1: Repository, Profile & Upload"]
    V1 --> V2["v2: Provisions, Curation & Temporal Effectivity"]
    V2 --> V3["v3: Legal Relations & Reverse References"]
    V3 --> V4["v4: Professional Workspace & Collections"]
    V4 --> V5["v5: Draft Editor, Versioning & Review"]
    V5 --> V6["v6: Proposed Changes, Impact Analysis & AI"]
```

### 1.2. Tổng quan Lộ trình 7 Phiên bản

| Version | Tên cột mốc | Tác nhân (Actors) hoạt động | Năng lực nghiệp vụ mở khóa | Resources mới bổ sung |
|---|---|---|---|---|
| **v0** | Nền tảng Xác thực, RBAC & Quản trị | `System Administrator`, khung tài khoản người dùng | Đăng ký/đăng nhập, quản lý phiên & rate limit trên **Redis (fallback RAM)**, phân quyền RBAC hệ thống, nhật ký audit (`BR-020`) | `User`, `Role`, `AuditLog` *(Session/Token/RateLimit/Idempotency lưu trên Redis/RAM)* |
| **v1** | Kho văn bản công khai, Profile & Upload | `System Administrator`, `Public Reader` | Quản lý `Profile` (phạm vi lớn nhất, độc lập tương tự `Collection` cấp hệ thống), nguồn khai thác, upload `LegalDocument` & `DocumentArtifact` gốc (PDF/HTML/DOCX + checksum), tra cứu công khai | `Profile`, `ExternalSource`, `LegalDocument`, `DocumentArtifact` |
| **v2** | Cấu trúc Điều khoản, Kiểm duyệt & Hiệu lực | + `Legal Data Curator` | Parse cấu trúc `Provision`, quy trình xác minh/công khai (`Imported → Published`), sự kiện pháp lý & tra cứu hiệu lực theo ngày (`as_of`), so sánh 2 mốc thời gian, bản hợp nhất có nhãn | `ParseJob`, `IngestionLog`, `Provision`, `EffectEvent`, `EffectEventTarget`, `ConsolidatedView` |
| **v3** | Đồ thị Quan hệ Pháp lý & Lịch sử Sửa đổi | `Public Reader`, `Legal Data Curator`, `Admin` | Chuẩn hóa taxonomy quan hệ, liên kết cấp văn bản & điều khoản (`AMENDS`, `REPLACES`, `CITES`,...), xác minh quan hệ, lịch sử sửa đổi & tìm kiếm ngược viện dẫn | `RelationType`, `LegalRelation` |
| **v4** | Không gian làm việc Chuyên môn (Workspace) | + `Legal Professional`, `Workspace Collaborator` (đọc/tải theo quyền) | Sở hữu tối đa 1 `Workspace` private, mời thành viên (`WorkspaceMember`), tổ chức `Collection` (tham chiếu không sao chép `BR-008`), `CollectionSequence`, upload `ResourceDocument` riêng, tạo quan hệ thủ công | `Workspace`, `WorkspaceMember`, `Collection`, `CollectionItem`, `CollectionSequence`, `ResourceDocument` |
| **v5** | Soạn thảo Dự thảo, Phiên bản & Cộng tác Review | `Legal Professional`, `Workspace Collaborator` (đầy đủ) | Soạn thảo `DraftDocument` có cấu trúc, snapshot `DraftVersion` bất biến, diff & khôi phục, bình luận, đề xuất chỉnh sửa, review/phê duyệt nội bộ, xuất DOCX/PDF, nhánh dự thảo (`P2`) | `DraftDocument`, `DraftVersion`, `DraftProvision`, `DraftBranch`, `Comment`, `DraftSuggestion`, `Review`, `ExportJob` |
| **v6** | Đề xuất Thay đổi, Phân tích Tác động & AI | + `AI Service` (Human-in-the-Loop) | Gắn `ProposedChange` từ dự thảo tới điều khoản hiện hành, phân tích tác động 3 cấp (trực tiếp, viện dẫn ngược, gián tiếp), `AI Service` trích xuất/đề xuất quan hệ & tác động (`Proposed`) chờ người có thẩm quyền xác nhận | `ProposedChange`, `ProposedChangeTarget`, `ImpactAnalysis`, `AIJob`, `AISuggestion` |

---

## 2. Chi tiết Phạm vi Nghiệp vụ, Resources & Endpoints từng Version

### Version 0 (`v0`) — Xác thực, Phân quyền (RBAC) & Quản trị Hệ thống

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Xây dựng lớp bảo mật lõi, định danh tài khoản, tách biệt vai trò nghiệp vụ với trạng thái đăng nhập, và bảo vệ nhật ký audit ngay từ ngày đầu.
- **Tác nhân**: `System Administrator` (`ACT-05`) và khung tài khoản nền cho mọi tác nhân đăng nhập sau này.

#### Phạm vi nghiệp vụ bổ sung
- Đăng ký, đăng nhập, đăng xuất và kiểm tra phiên hiện tại. Toàn bộ trạng thái xác thực động (**session/bearer token, verification token, rate limit, idempotency key**) lưu trên **Redis** (tự động fallback sang **RAM in-memory** khi chưa bật Redis), không lưu bảng phiên lên DB quan hệ (`NFR-007`).
- Quản lý hồ sơ tài khoản cá nhân và phân quyền vai trò toàn hệ thống (`PUBLIC_READER`, `LEGAL_PROFESSIONAL`, `CURATOR`, `ADMIN` — `UC-17`).
- Ghi nhận và tra cứu `AuditLog` bất biến đối với các thao tác tài khoản, phân quyền và đăng nhập quan trọng (`BR-020`, `NFR-016`).
- Cung cấp health probes (`/healthz`, `/readyz`) cho hạ tầng vận hành.

#### Resources mới bổ sung
| Resource | Vai trò & Ràng buộc chính |
|---|---|
| `User` | Tài khoản định danh bền vững (`id`, `email` unique, `display_name`, `roles[]`, `user_status`: `ACTIVE\|SUSPENDED`, `created_at`). |
| `Session / RateLimit` *(Redis / RAM)* | Dữ liệu xác thực tạm thời có TTL lưu qua Better Auth `secondaryStorage` trên Redis (fallback RAM), thu hồi tức thì khi `sign-out` hoặc khóa tài khoản, không tạo bảng SQL. |
| `AuditLog` | Bản ghi chỉ đọc (`actor_id`, `action`, `target_type`, `target_id`, `result`, `ip_address`, `created_at`), cấm sửa/xóa qua API và ở tầng DB. |

#### Endpoints bổ sung (`v0`)
> Quy ước: Các endpoint nghiệp vụ bên dưới dùng tiền tố `/api/v1`, trừ nhóm `/healthz`, `/readyz` và `/api/auth/*`.

| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/healthz` | Public | Liveness probe (tiến trình sống). |
| `GET` | `/readyz` | Public | Readiness probe (kiểm tra kết nối DB → `503` nếu lỗi). |
| `POST` | `/api/auth/sign-up/email` | Public | Đăng ký tài khoản (`rate limit`). |
| `POST` | `/api/auth/sign-in/email` | Public | Đăng nhập, trả Cookie `HttpOnly` và/hoặc `Bearer` token. |
| `POST` | `/api/auth/sign-out` | Authenticated | Thu hồi phiên hiện tại ngay lập tức. |
| `GET` | `/api/auth/get-session` | Optional | Lấy thông tin phiên hiện tại. |
| `GET` | `/users/me` | Authenticated | Xem thông tin tài khoản và vai trò của bản thân. |
| `PATCH` | `/users/me` | Authenticated | Cập nhật `display_name` (chặn tự sửa `roles` → `422`/`403`). |
| `GET` | `/admin/users` | `ADMIN` | Danh sách tài khoản (lọc `q`, `role`, `user_status`, phân trang). |
| `GET` | `/admin/users/{user_id}` | `ADMIN` | Chi tiết tài khoản. |
| `PATCH` | `/admin/users/{user_id}` | `ADMIN` | Gán/thu hồi vai trò (`roles`) hoặc đổi trạng thái (`ACTIVE`/`SUSPENDED`), tự ghi `AuditLog`. |
| `GET` | `/admin/audit-logs` | `ADMIN` | Tra cứu nhật ký hệ thống (`actor_id`, `action`, `from`, `to`). |
| `GET` | `/admin/audit-logs/{log_id}` | `ADMIN` | Chi tiết một bản ghi audit. |

---

### Version 1 (`v1`) — Kho Văn bản Công khai, Profile & Upload Tài liệu Nguồn

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Hình thành **Public Legal Repository** cơ bản: Admin quản lý `Profile` độc lập (phạm vi lớn nhất cấp hệ thống, tương tự `Collection` cho kho công khai/nội bộ), khai báo nguồn khai thác hợp pháp, upload văn bản và artifact gốc; `Public Reader` duyệt Profile, tìm kiếm và đọc/tải văn bản công khai.
- **Tác nhân**: `System Administrator` (`ACT-05`) và `Public Reader` (`ACT-01`, không bắt buộc đăng nhập đối với Profile `PUBLIC`).

#### Phạm vi nghiệp vụ bổ sung
- Quản lý `Profile` như phạm vi quản lý lớn nhất, độc lập, hoạt động tương tự một `Collection` / singleton container cấp hệ thống với `visibility`: `PUBLIC | PRIVATE` — kiểm tra quyền ở tầng backend, không chỉ ẩn UI (`BR-007`, `UR-01`).
- Lưu trữ thông tin nguồn khai thác bên ngoài (`ExternalSource`) để kiểm soát điều kiện bản quyền và truy xuất nguồn gốc (`BR-004`).
- Tạo `LegalDocument` thuộc `Profile` với metadata đầy đủ (`document_number`, `document_type`, `title`, `issuer`, `signing_date`, `promulgation_date`, `publication_date`, `document_authenticity_status`, `data_status`), không dùng riêng `document_number` làm khóa duy nhất.
- Upload **DocumentArtifact** gốc (`ORIGINAL_HTML`, `ORIGINAL_PDF`, `ORIGINAL_DOCX`) dạng bất biến kèm `checksum` (SHA-256) và giới hạn kích thước/loại file (`BR-003`, `BR-004`).
- Tra cứu công khai văn bản trong các Profile được phép truy cập: tìm theo tiêu đề, số hiệu, lọc theo loại văn bản, cơ quan ban hành, khoảng ngày ban hành (`UC-01`, `FR-001`, `FR-002`, `FR-005`, `FR-006`, `FR-008`).

#### Resources mới bổ sung
| Resource | Vai trò & Ràng buộc chính |
|---|---|
| `Profile` | Phạm vi tập hợp văn bản lớn nhất và độc lập cấp hệ thống (`id`, `slug` unique toàn cục, `name`, `profile_type`, `visibility`: `PUBLIC\|PRIVATE`, `status`). |
| `ExternalSource` | Nguồn dữ liệu gốc (`id`, `source_name`, `source_url`, `source_type`, `license_terms`, `usage_scope`). |
| `LegalDocument` | Văn bản độc lập (`id`, `profile_id`, `document_number`, `document_type`, `title`, `issuer`, các mốc ngày, `document_authenticity_status`, `data_status`). |
| `DocumentArtifact` | Biểu diễn vật lý bất biến của văn bản (`id`, `document_id`, `source_id`, `artifact_type`, `storage_uri`, `checksum`, `verified`). |

#### Endpoints bổ sung (`v1`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/profiles` | Public / Auth | Danh sách Profile (`Public Reader` chỉ thấy `visibility=PUBLIC`). |
| `POST` | `/profiles` | `ADMIN` | Tạo `Profile` mới (`201` + `Location`). |
| `GET` | `/profiles/{profile_id}` | Public (nếu `PUBLIC`) / Auth | Chi tiết Profile (`PRIVATE` trả `404`/`403` cho khách). |
| `PATCH` | `/profiles/{profile_id}` | `ADMIN` | Đổi tên, `visibility`, `status` của Profile. |
| `DELETE` | `/profiles/{profile_id}` | `ADMIN` | Lưu trữ/xóa mềm Profile (chặn nếu còn văn bản đang công khai → `409`). |
| `GET` | `/external-sources` | `ADMIN` | Liệt kê nguồn dữ liệu bên ngoài. |
| `POST` | `/external-sources` | `ADMIN` | Khai báo nguồn dữ liệu được phép khai thác. |
| `GET` | `/external-sources/{source_id}` | `ADMIN` | Chi tiết nguồn dữ liệu. |
| `PATCH` | `/external-sources/{source_id}` | `ADMIN` | Cập nhật điều khoản sử dụng / metadata nguồn. |
| `GET` | `/profiles/{profile_id}/legal-documents` | Public (Profile `PUBLIC`) / Auth | Liệt kê văn bản trong Profile, hỗ trợ phân trang, sort, sparse fields. |
| `POST` | `/profiles/{profile_id}/legal-documents` | `ADMIN` | Tạo metadata `LegalDocument` (`201` + `Location` + `ETag`). |
| `GET` | `/legal-documents` | Public / Auth | Tra cứu tổng hợp trên các Profile hợp lệ (`?q=&document_number=&document_type=&issuer=&profile_id=&promulgated_after=&promulgated_before=`). |
| `GET` | `/legal-documents/{document_id}` | Public (Profile `PUBLIC`) / Auth | Xem metadata văn bản + danh sách artifact tóm tắt (`If-None-Match` → `304`). |
| `PATCH` | `/legal-documents/{document_id}` | `ADMIN` | Hiệu chỉnh metadata (ghi `AuditLog`, không làm mất giá trị cũ; kiểm tra `If-Match` → `412`). |
| `POST` | `/legal-documents/{document_id}/artifacts` | `ADMIN` | Upload `multipart/form-data` artifact gốc (`ORIGINAL_HTML`/`PDF`/`DOCX`), tính SHA-256, chống trùng checksum (`409`). |
| `GET` | `/legal-documents/{document_id}/artifacts` | Public (Profile `PUBLIC`) / Auth | Danh sách artifact của văn bản. |
| `GET` | `/artifacts/{artifact_id}` | Public (Profile `PUBLIC`) / Auth | Metadata của một artifact (`checksum`, `artifact_type`, `source_id`). |
| `GET` | `/artifacts/{artifact_id}/content` | Public (Profile `PUBLIC`) / Auth | Tải/xem nội dung artifact gốc (`Content-Disposition` an toàn + `ETag: "<sha256>"`). |

---

### Version 2 (`v2`) — Cấu trúc Điều khoản (`Provision`), Kiểm duyệt Dữ liệu & Hiệu lực Theo thời gian

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Nâng cấp kho văn bản từ mức tệp tĩnh lên **mức cấu trúc điều khoản** (Phần/Chương/Mục/Điều/Khoản/Điểm/Phụ lục), đưa quy trình kiểm duyệt của **Legal Data Curator** vào vận hành và hiện thực hóa **Legal Effectivity Engine** (hiệu lực theo thời gian thực + thời gian ghi nhận).
- **Tác nhân bổ sung**: `Legal Data Curator` (`ACT-04`) cùng `Public Reader` và `System Administrator`.

#### Phạm vi nghiệp vụ bổ sung
- **Parser & Artifact trích xuất**: Chạy parser phân tích `ORIGINAL_HTML`/`PDF`/`DOCX` thành `STRUCTURED_JSON`, `TEXT_EXTRACT` và cây `Provision` (`FR-403`, `FR-408`). Chạy lại parser luôn sinh artifact mới gắn `parser_version`, **không ghi đè artifact gốc** (`BP-01`, `FR-408`).
- **Quy trình kiểm duyệt của Curator (`UC-16`, `US-DATA-01`, `FR-406`, `UR-06`)**: Tách bạch `data_status` (`IMPORTED → PENDING_VERIFICATION → VERIFIED → PUBLISHED → ARCHIVED`) khỏi trạng thái hiệu lực pháp lý (`BR-005`). Đánh dấu khóa chỉnh sửa nội dung sau khi `PUBLISHED` (`BR-001`). Ghi nhận `IngestionLog`.
- **Tra cứu chi tiết tới Điều/Khoản/Điểm (`UC-02`, `FR-003`, `FR-004`, `FR-007`)**: Full-text search tiếng Việt có dấu và không dấu (`NFR-011`, `NFR-012`), truy vấn theo cấu trúc cây hoặc danh sách phẳng.
- **Hiệu lực theo thời gian & Bản hợp nhất (`UC-03`, `FR-011`, `FR-012`, `US-PUB-02`, `BR-006`)**:
  - Quản lý `EffectEvent` & `EffectEventTarget` theo 2 trục thời gian (`Valid Time` và `Transaction Time`), hỗ trợ hiệu lực toàn văn hoặc từng `Provision` riêng lẻ (phát sinh, đình chỉ, khôi phục, sửa đổi, thay thế, bãi bỏ).
  - Nếu thiếu dữ liệu hiệu lực, hệ thống trả về trạng thái `INSUFFICIENT_DATA` (*"Chưa đủ căn cứ"*) thay vì suy đoán (`BR-019`).
  - Sinh `CONSOLIDATED_VIEW` (bản hợp nhất tại ngày `as_of`) luôn gắn nhãn rõ là bản tổng hợp do hệ thống tạo và dẫn nguồn (`BP-08`), hỗ trợ so sánh nội dung giữa hai mốc thời gian.

#### Resources mới & Mở rộng additive
| Resource | Thay đổi | Vai trò & Ràng buộc chính |
|---|---|---|
| `ParseJob` | **Mới** | Job bất đồng bộ kích hoạt parser trên một `artifact_id` (`status`: `QUEUED\|RUNNING\|SUCCEEDED\|FAILED`, `parser_version`). |
| `IngestionLog` | **Mới** | Lịch sử nhập liệu, chạy parser và kiểm tra toàn vẹn dữ liệu (`FR-405`, `FR-407`). |
| `Provision` | **Mới** | Đơn vị cấu trúc phân cấp (`id`, `document_id`, `parent_id`, `provision_type`, `ordinal`, `label`, `heading`, `content`, `display_order`, `path`, `source_anchor`). |
| `EffectEvent` | **Mới** | Sự kiện pháp lý tác động hiệu lực (`event_type`, `event_date`, `legal_basis`, `recorded_at` — Transaction Time). |
| `EffectEventTarget` | **Mới** | Phạm vi tác động tới toàn văn hoặc từng `provision_id` (`effect_action`, `valid_from`, `valid_to` — Valid Time). |
| `LegalDocument` | **Mở rộng** | Thêm bước chuyển trạng thái `IMPORTED → PENDING_VERIFICATION → VERIFIED → PUBLISHED → ARCHIVED` qua `PATCH` cho vai trò `CURATOR`; thêm bộ lọc `data_status` trên `GET /legal-documents`. |

#### Endpoints bổ sung (`v2`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `POST` | `/legal-documents/{document_id}/parse-jobs` | `CURATOR`, `ADMIN` | Kích hoạt parser tạo `STRUCTURED_JSON` + cây `Provision` mà không sửa artifact gốc (`202 Accepted` + `Location`). |
| `GET` | `/parse-jobs/{job_id}` | `CURATOR`, `ADMIN` | Kiểm tra tiến độ và kết quả parser. |
| `GET` | `/legal-documents/{document_id}/ingestion-logs` | `CURATOR`, `ADMIN` | Xem lịch sử nhập, checksum, xử lý và chuyển trạng thái xác minh. |
| `GET` | `/legal-documents/{document_id}/provisions` | Public / Auth | Lấy cấu trúc điều khoản (`?view=tree\|flat&provision_type=ARTICLE`). |
| `GET` | `/provisions` | Public / Auth | Tìm kiếm toàn văn & theo số điều/khoản/điểm (`?q=&document_id=&provision_type=&ordinal=`, hỗ trợ không dấu). |
| `GET` | `/provisions/{provision_id}` | Public / Auth | Chi tiết một điều khoản + breadcrumbs cha-con + `source_anchor`. |
| `GET` | `/legal-documents/{document_id}/effect-events` | Public / Auth | Danh sách sự kiện pháp lý liên quan đến văn bản. |
| `POST` | `/legal-documents/{document_id}/effect-events` | `CURATOR` | Ghi nhận sự kiện pháp lý + danh sách `targets[]` (toàn văn hoặc theo từng `provision_id`). |
| `GET` | `/effect-events/{event_id}` | Public / Auth | Chi tiết sự kiện pháp lý và các `EffectEventTarget`. |
| `PATCH` | `/effect-events/{event_id}` | `CURATOR` | Cập nhật căn cứ, `valid_from`/`valid_to` (ghi audit). |
| `DELETE` | `/effect-events/{event_id}` | `CURATOR` | Xóa sự kiện nhập nhầm (chỉ khi chưa khóa/có audit). |
| `GET` | `/legal-documents/{document_id}/effectivity` | Public / Auth | Tra cứu tình trạng hiệu lực văn bản tại ngày `?as_of=YYYY-MM-DD` (trả `INSUFFICIENT_DATA` nếu thiếu căn cứ). |
| `GET` | `/provisions/{provision_id}/effectivity` | Public / Auth | Tra cứu hiệu lực chi tiết của một điều khoản tại ngày `?as_of=YYYY-MM-DD`. |
| `GET` | `/legal-documents/{document_id}/consolidated-view` | Public / Auth | Trả bản hợp nhất tại ngày `?as_of=YYYY-MM-DD`, gắn cờ `is_system_consolidated: true` và dẫn nguồn từng đoạn. |
| `GET` | `/legal-documents/{document_id}/temporal-diff` | Public / Auth | So sánh nội dung và hiệu lực của văn bản giữa hai mốc `?from=YYYY-MM-DD&to=YYYY-MM-DD`. |

---

### Version 3 (`v3`) — Đồ thị Quan hệ Pháp lý & Lịch sử Sửa đổi

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Xây dựng lớp đồ thị tri thức pháp lý (Legal Relationship Layer) kết nối các văn bản và điều khoản theo taxonomy chuẩn hóa, phục vụ tra cứu lịch sử sửa đổi và tìm kiếm ngược các văn bản đang viện dẫn lẫn nhau.
- **Tác nhân**: `Public Reader`, `Legal Data Curator` (`UC-04`, `UC-13`, `UC-14`, `US-DATA-02`), `System Administrator`.

#### Phạm vi nghiệp vụ bổ sung
- Quản lý danh mục chuẩn loại quan hệ (`RelationType` taxonomy, có cấu hình phạm vi áp dụng — `NFR-015`), bao gồm 4 nhóm từ SRS Mục 10:
  1. Sửa đổi & hiệu lực (`AMENDS`, `SUPPLEMENTS`, `REPLACES`, `REPEALS`, `ANNULS`, `SUSPENDS`, `REINSTATES`, `EXTENDS`, `CORRECTS`, `INVALIDATES`).
  2. Hướng dẫn & triển khai (`GUIDES`, `DETAILS`, `IMPLEMENTS`, `AUTHORIZES`, `DELEGATES`, `EXECUTES`).
  3. Viện dẫn & căn cứ (`CITES`, `BASED_ON`, `REFERS_TO`, `DEFINES_TERM_FROM`, `CROSS_REFERENCES`).
  4. Nội dung & hệ thống (`COMPLEMENTS`, `EXCEPTS`, `CONFLICTS_WITH`, `SUPERSEDES`, `CONSOLIDATES`, `CODIFIES`, `INTERPRETS`, `SIMILAR_TO`, `RELATED_TO`).
- Liên kết **nhiều-nhiều** có hướng giữa văn bản/điều khoản nguồn và văn bản/điều khoản đích (`FR-009`, `FR-301..305`), lưu kèm `valid_from`, `valid_to`, `evidence_text`, `source_reference`.
- Phân tách rõ nguồn gốc (`assertion_source`: `OFFICIAL_SOURCE | USER_CREATED | AI_SUGGESTED | SYSTEM_INFERRED`) và trạng thái xác minh (`verification_status`: `PROPOSED | VERIFIED | REJECTED | DISPUTED` — `BR-017`, `UR-09`).
- Hiển thị lịch sử sửa đổi (`UC-04`, `FR-010`, `US-PUB-03`), tìm kiếm ngược văn bản đang viện dẫn một điều khoản (`FR-013`), và xuất đồ thị quan hệ cho văn bản (`FR-014`).

#### Resources mới bổ sung
| Resource | Vai trò & Ràng buộc chính |
|---|---|
| `RelationType` | Danh mục taxonomy quan hệ chuẩn (`code` PK, `category`, `name`, `description`, `allow_self_reference`, `applicable_doc_types[]`, `is_active`). |
| `LegalRelation` | Cạnh quan hệ có hướng (`source_document_id`, `target_document_id`, `source_provision_id?`, `target_provision_id?`, `relation_type`, `valid_from`, `valid_to`, `assertion_source`, `verification_status`, `evidence_text`, `source_reference`, `created_by`, `verified_by`). |

#### Endpoints bổ sung (`v3`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/relation-types` | Public / Auth | Danh mục các mã quan hệ chuẩn đang hoạt động (`?category=`). |
| `POST` | `/admin/relation-types` | `ADMIN` | Thêm loại quan hệ mới vào taxonomy mà không cần đổi DB schema (`NFR-015`). |
| `PATCH` | `/admin/relation-types/{code}` | `ADMIN` | Cập nhật cấu hình phạm vi áp dụng hoặc bật/tắt loại quan hệ. |
| `GET` | `/legal-relations` | Public / Auth | Lọc danh sách quan hệ (`?source_document_id=&target_document_id=&relation_type=&verification_status=&assertion_source=`). `Public Reader` mặc định chỉ thấy `VERIFIED`. |
| `POST` | `/legal-relations` | `CURATOR` | Tạo quan hệ pháp lý cấp văn bản hoặc điều khoản (`201` + `Location`, chặn tự trỏ khi `RelationType` không cho phép → `422`). |
| `GET` | `/legal-relations/{relation_id}` | Public / Auth | Chi tiết một quan hệ kèm dẫn chứng và thông tin xác minh. |
| `PATCH` | `/legal-relations/{relation_id}` | `CURATOR` | Cập nhật nội dung hoặc chuyển `verification_status` (`PROPOSED → VERIFIED | REJECTED | DISPUTED`), tự gán `verified_by`. |
| `DELETE` | `/legal-relations/{relation_id}` | `CURATOR` | Xóa quan hệ chưa xác minh hoặc thu hồi quan hệ lỗi (ghi audit). |
| `GET` | `/legal-documents/{document_id}/relations` | Public / Auth | Toàn bộ quan hệ đi vào/đi ra của văn bản (`?direction=in\|out\|both`). |
| `GET` | `/legal-documents/{document_id}/amendment-history` | Public / Auth | Dòng thời gian lịch sử bị sửa đổi, bổ sung, thay thế, bãi bỏ (toàn văn hoặc một phần). |
| `GET` | `/provisions/{provision_id}/references` | Public / Auth | Tìm kiếm ngược & xuôi các điều khoản/văn bản đang viện dẫn tới `provision_id` (`?direction=incoming\|outgoing`). |
| `GET` | `/legal-documents/{document_id}/relation-graph` | Public / Auth | Trả tập `nodes` và `edges` phục vụ hiển thị đồ thị quan hệ (`?depth=1..3`). |

---

### Version 4 (`v4`) — Không gian làm việc Chuyên môn (Workspace, Collection & Tài liệu riêng)

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Mở phân hệ **Professional Workspace**, cho phép người dùng chuyên môn tổ chức không gian nghiên cứu riêng tư, gom văn bản công khai theo dạng tham chiếu không nhân bản, tải lên tài liệu nội bộ và chia sẻ quyền truy cập cho cộng tác viên.
- **Tác nhân bổ sung**: `Legal Professional` (`ACT-02`) và `Workspace Collaborator` (`ACT-03`, ở phạm vi đọc/đóng góp tài liệu trong Workspace/Collection).

#### Phạm vi nghiệp vụ bổ sung
- **Quản lý Workspace (`UC-05`, `FR-101..103`, `BR-010`, `BR-011`, `UR-03..05`, `UR-08`)**:
  - Workspace mặc định là `private`. Mỗi `Legal Professional` sở hữu **tối đa 1 Workspace** (enforced bởi unique constraint trên `owner_user_id`; tạo cái thứ 2 ⇒ `409`).
  - Mời và quản lý thành viên (`WorkspaceMember`) với các vai trò phân quyền chi tiết (`OWNER`, `EDITOR`, `REVIEWER`, `VIEWER`), hỗ trợ thu hồi quyền tức thì và ghi audit tải xuống/chia sẻ (`15.5`).
  - Kiểm soát ranh giới tenant: truy cập chéo Workspace không có quyền trả `404` để chống dò quét ID.
- **Quản lý Collection & CollectionSequence (`UC-06`, `UC-07`, `FR-104`, `FR-105`, `FR-107`, `BR-008`, `BR-009`)**:
  - `CollectionItem` chỉ **tham chiếu** tới `LegalDocument` từ Public Repository (không sao chép nội dung gốc). Một văn bản chính thức có thể nằm trong nhiều Collection.
  - `CollectionSequence` sắp xếp các Collection theo thứ tự giai đoạn/phương án và hỗ trợ xem khác biệt giữa các Collection trong chuỗi (`US-PRO-03`).
- **Tài liệu riêng (`UC-08`, `FR-106`, `15.3`, `UR-07`)**:
  - Upload `ResourceDocument` (tài liệu nội bộ, ý kiến tư vấn, bình luận...) tách biệt khỏi kho văn bản pháp luật chính thức, lưu checksum và quyền truy cập.
- **Tìm kiếm & Quan hệ thủ công trong Workspace (`FR-110`, `UC-13`)**:
  - Tìm kiếm nội bộ trong phạm vi tài liệu thuộc Workspace.
  - Mở quyền cho `Legal Professional` tạo `LegalRelation` thủ công (`assertion_source = USER_CREATED`, `verification_status = PROPOSED`) tách biệt với quan hệ chính thức (`BR-017`, `UR-09`).

#### Resources mới & Mở rộng additive
| Resource | Thay đổi | Vai trò & Ràng buộc chính |
|---|---|---|
| `Workspace` | **Mới** | Không gian riêng (`id`, `owner_user_id` UNIQUE, `name`, `visibility: PRIVATE`). |
| `WorkspaceMember` | **Mới** | Thành viên (`workspace_id`, `user_id`, `role`: `OWNER\|EDITOR\|REVIEWER\|VIEWER`, `member_status`). |
| `Collection` | **Mới** | Tập tài liệu trong Workspace (`workspace_id`, `name`, `collection_type`, `visibility`, `is_archived`). |
| `CollectionItem` | **Mới** | Mục tham chiếu (`collection_id`, `legal_document_id` XOR `resource_document_id` — kiểm tra ràng buộc đúng 1 khóa ngoại). |
| `CollectionSequence` & `CollectionSequenceItem` | **Mới** | Chuỗi Collection có thứ tự (`sequence_id`, `collection_id`, `position` unique trong sequence). |
| `ResourceDocument` | **Mới** | Tài liệu riêng do người dùng tải lên (`workspace_id`, `title`, `resource_type`, `storage_uri`, `checksum`, `uploaded_by`). |
| `LegalRelation` | **Mở rộng** | Cho phép `Legal Professional` gọi `POST /legal-relations` trong phạm vi Workspace với `assertion_source=USER_CREATED` (ép cứng `verification_status=PROPOSED`). |

#### Endpoints bổ sung (`v4`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/workspaces` | `PROFESSIONAL`, `COLLABORATOR` | Danh sách Workspace mình sở hữu hoặc được mời (`my_role`). |
| `POST` | `/workspaces` | `PROFESSIONAL` | Tạo Workspace cá nhân (nếu đã sở hữu 1 Workspace ⇒ `409`). |
| `GET` | `/workspaces/{workspace_id}` | Member (`READ`) | Chi tiết Workspace (ngoài Workspace ⇒ `404`). |
| `PATCH` | `/workspaces/{workspace_id}` | `OWNER` | Đổi tên Workspace. |
| `DELETE` | `/workspaces/{workspace_id}` | `OWNER` | Xóa Workspace và dọn dữ liệu riêng liên quan. |
| `GET` | `/workspaces/{workspace_id}/members` | Member (`READ`) | Danh sách thành viên và vai trò. |
| `POST` | `/workspaces/{workspace_id}/members` | `OWNER` | Mời thành viên theo `email` + `role` (`EDITOR\|REVIEWER\|VIEWER`). |
| `PATCH` | `/workspaces/{workspace_id}/members/{member_id}` | `OWNER` | Thay đổi vai trò hoặc trạng thái lời mời của thành viên. |
| `DELETE` | `/workspaces/{workspace_id}/members/{member_id}` | `OWNER` hoặc tự rời | Thu hồi quyền truy cập ngay lập tức (chặn xóa `OWNER` → `409`). |
| `GET` | `/workspaces/{workspace_id}/items` | Member (`READ`) | Tìm kiếm nội bộ trong toàn bộ tài liệu của Workspace (`?q=&type=`). |
| `GET` | `/workspaces/{workspace_id}/collections` | Member (`READ`) | Danh sách Collection trong Workspace. |
| `POST` | `/workspaces/{workspace_id}/collections` | `OWNER`, `EDITOR` | Tạo Collection mới. |
| `GET` | `/collections/{collection_id}` | Member (`READ`) | Chi tiết Collection. |
| `PATCH` | `/collections/{collection_id}` | `OWNER`, `EDITOR` | Đổi tên, lưu trữ (`is_archived`), cập nhật metadata. |
| `DELETE` | `/collections/{collection_id}` | `OWNER`, `EDITOR` | Xóa Collection (chỉ xóa liên kết tham chiếu, không xóa văn bản gốc). |
| `GET` | `/collections/{collection_id}/items` | Member (`READ`) | Danh sách mục tài liệu trong Collection. |
| `POST` | `/collections/{collection_id}/items` | `OWNER`, `EDITOR` | Gắn tham chiếu `legal_document_id` hoặc `resource_document_id` (đúng 1 loại → sai trả `422`). |
| `DELETE` | `/collection-items/{item_id}` | `OWNER`, `EDITOR` | Gỡ tài liệu khỏi Collection. |
| `GET` | `/workspaces/{workspace_id}/collection-sequences` | Member (`READ`) | Danh sách chuỗi Collection. |
| `POST` | `/workspaces/{workspace_id}/collection-sequences` | `OWNER`, `EDITOR` | Tạo chuỗi Collection mới. |
| `GET` | `/collection-sequences/{sequence_id}` | Member (`READ`) | Xem thứ tự các Collection trong chuỗi. |
| `PATCH` | `/collection-sequences/{sequence_id}` | `OWNER`, `EDITOR` | Đổi tên chuỗi Collection. |
| `DELETE` | `/collection-sequences/{sequence_id}` | `OWNER`, `EDITOR` | Xóa chuỗi Collection. |
| `PUT` | `/collection-sequences/{sequence_id}/items` | `OWNER`, `EDITOR` | Cập nhật danh sách và thứ tự `position` các Collection trong chuỗi (unique `position`). |
| `GET` | `/collection-sequences/{sequence_id}/diff` | Member (`READ`) | So sánh sự khác biệt tài liệu giữa hai Collection (`?from_collection_id=&to_collection_id=`). |
| `GET` | `/workspaces/{workspace_id}/resource-documents` | Member (`READ`) | Danh sách tài liệu riêng trong Workspace. |
| `POST` | `/workspaces/{workspace_id}/resource-documents` | `OWNER`, `EDITOR` | Upload tài liệu bổ sung (`multipart/form-data`), lưu checksum & metadata. |
| `GET` | `/resource-documents/{resource_document_id}` | Member (`READ`) | Metadata tài liệu riêng. |
| `PATCH` | `/resource-documents/{resource_document_id}` | `OWNER`, `EDITOR` | Sửa tiêu đề, `resource_type`. |
| `DELETE` | `/resource-documents/{resource_document_id}` | `OWNER`, `EDITOR` | Xóa tài liệu riêng. |
| `GET` | `/resource-documents/{resource_document_id}/content` | Member (`READ`) | Tải nội dung tài liệu riêng (ghi `AuditLog` lượt tải). |

---

### Version 5 (`v5`) — Trình Soạn thảo Dự thảo, Phiên bản & Cộng tác Review

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Biến Workspace thành môi trường biên tập văn bản quy phạm pháp luật thực thụ: tạo dự thảo độc lập không làm biến đổi văn bản gốc (`BP-01`, `UR-02`), lưu trữ lịch sử phiên bản bất biến (`DraftVersion`), so sánh/khôi phục phiên bản, cộng tác bình luận/đề xuất/review, và xuất bản thảo DOCX/PDF.
- **Tác nhân**: `Legal Professional` (`ACT-02`) và `Workspace Collaborator` (`ACT-03` kích hoạt đầy đủ vai trò `EDITOR`, `REVIEWER`, `VIEWER`).

#### Phạm vi nghiệp vụ bổ sung
- **Soạn thảo Dự thảo có cấu trúc (`UC-09`, `FR-201..203`)**:
  - Tạo `DraftDocument` (có thể chọn `base_document_id` làm văn bản nền mà không sửa văn bản nền đó).
  - Soạn thảo JSON có cấu trúc Chương/Điều/Khoản/Điểm; tự động lưu (autosave) thông qua `PUT /drafts/{draft_id}/content` với **Optimistic Concurrency Control (`ETag` / `If-Match`)** để tránh ghi đè mù giữa nhiều tab hoặc cộng tác viên (`412`/`428`).
- **Quản lý Phiên bản bất biến, Diff & Khôi phục (`UC-10`, `UC-11`, `FR-204..207`, `BR-014`, `BR-015`)**:
  - Đóng băng nội dung hiện tại thành `DraftVersion` bất biến (`version_number` tăng dần duy nhất, `parent_version_id`, `commit_message`, `checksum`) và tách thành `DraftProvision`.
  - So sánh (`diff`) giữa hai `DraftVersion` ở cấp văn bản hoặc điều khoản.
  - Khôi phục phiên bản cũ bằng cách **tạo `DraftVersion` mới** sao chép từ `source_version_id`, không bao giờ xóa lịch sử các phiên bản sau (`BR-015`).
- **Cộng tác & Review nội bộ (`UC-12`, `FR-208..210`, `US-COL-01..03`)**:
  - `Comment`: Bình luận neo theo vị trí đoạn/điều khoản (`anchor_reference`), hỗ trợ trạng thái `OPEN | RESOLVED`.
  - `DraftSuggestion`: Cộng tác viên đề xuất chỉnh sửa mà **không ghi đè** nội dung chính của tác giả (`ACCEPTED | REJECTED | PENDING`).
  - `Review`: Ghi nhận quyết định thẩm định đối với một `DraftVersion` cụ thể (`APPROVED | CHANGES_REQUESTED | REJECTED`).
- **Xuất dự thảo & Mở rộng P2 (`FR-211..213`)**:
  - Xuất dự thảo ra định dạng `DOCX` / `PDF` qua tác vụ nền (`ExportJob`).
  - Hỗ trợ nhánh dự thảo song song (`DraftBranch` — `FR-212`) để thử nghiệm nhiều phương án sửa đổi.

#### Resources mới & Mở rộng additive
| Resource | Thay đổi | Vai trò & Ràng buộc chính |
|---|---|---|
| `DraftDocument` | **Mới** | Dự thảo logic (`workspace_id`, `base_document_id?`, `title`, `status`, `current_version_id`, `working_content` JSON, `etag_version`). |
| `DraftVersion` | **Mới** | Snapshot bất biến (`draft_id`, `branch_id?`, `version_number` unique theo draft, `parent_version_id`, `storage_uri`, `commit_message`, `checksum`). |
| `DraftProvision` | **Mới** | Cây điều khoản trích xuất từ một `DraftVersion`. |
| `DraftBranch` | **Mới (P2)** | Nhánh/phương án song song của `DraftDocument` (`name`, `base_version_id`, `head_version_id`). |
| `Comment` | **Mới** | Thảo luận gắn `draft_id`, `version_id?`, `anchor_reference`, `status`. |
| `DraftSuggestion` | **Mới** | Đề xuất sửa đổi đoạn/điều khoản do cộng tác viên gửi (`target_anchor`, `proposed_content`, `status`). |
| `Review` | **Mới** | Kết quả thẩm định một `DraftVersion` (`decision`, `comment`, `reviewed_at`). |
| `ExportJob` | **Mới** | Job xuất tệp `DOCX`/`PDF` bất đồng bộ. |
| `CollectionItem` | **Mở rộng** | Hỗ trợ thêm khóa ngoại thứ 3 là `draft_document_id` (vẫn đảm bảo đúng 1 trong 3 loại tài liệu trên mỗi item). |

#### Endpoints bổ sung (`v5`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/workspaces/{workspace_id}/drafts` | Member (`READ`) | Danh sách dự thảo trong Workspace (`?status=&base_document_id=`). |
| `POST` | `/workspaces/{workspace_id}/drafts` | `OWNER`, `EDITOR` | Tạo `DraftDocument` mới (có thể kèm `base_document_id`). |
| `GET` | `/drafts/{draft_id}` | Member (`READ`) | Chi tiết dự thảo + `ETag`. |
| `PATCH` | `/drafts/{draft_id}` | `OWNER`, `EDITOR` | Sửa `title`, `status` (`EDITING \| IN_REVIEW \| APPROVED \| ARCHIVED`). |
| `DELETE` | `/drafts/{draft_id}` | `OWNER`, `EDITOR` | Xóa mềm dự thảo. |
| `GET` | `/drafts/{draft_id}/content` | Member (`READ`) | Đọc nội dung đang soạn thảo (kèm `ETag`). |
| `PUT` | `/drafts/{draft_id}/content` | `OWNER`, `EDITOR` | Lưu / autosave nội dung cấu trúc (**bắt buộc `If-Match`** → `428`/`412`). |
| `GET` | `/drafts/{draft_id}/versions` | Member (`READ`) | Lịch sử các `DraftVersion` đã tạo. |
| `POST` | `/drafts/{draft_id}/versions` | `OWNER`, `EDITOR` | Tạo snapshot `DraftVersion` mới (truyền `commit_message`, hoặc truyền `restore_from_version_id` để khôi phục thành phiên bản mới không mất lịch sử). |
| `GET` | `/draft-versions/{version_id}` | Member (`READ`) | Chi tiết nội dung của một snapshot. |
| `GET` | `/draft-versions/{version_id}/provisions` | Member (`READ`) | Cấu trúc điều khoản (`DraftProvision`) của snapshot. |
| `GET` | `/drafts/{draft_id}/diff` | Member (`READ`) | So sánh khác biệt giữa hai phiên bản (`?from_version_id=&to_version_id=&granularity=document\|provision`). |
| `GET` | `/drafts/{draft_id}/branches` | Member (`READ`) | Danh sách nhánh/phương án dự thảo (`P2`). |
| `POST` | `/drafts/{draft_id}/branches` | `OWNER`, `EDITOR` | Tạo nhánh phương án mới từ `base_version_id`. |
| `PATCH` | `/draft-branches/{branch_id}` | `OWNER`, `EDITOR` | Đổi tên hoặc đóng nhánh. |
| `DELETE` | `/draft-branches/{branch_id}` | `OWNER`, `EDITOR` | Xóa nhánh phương án. |
| `GET` | `/drafts/{draft_id}/comments` | Member (`READ`) | Danh sách bình luận (`?version_id=&status=OPEN\|RESOLVED`). |
| `POST` | `/drafts/{draft_id}/comments` | `OWNER`, `EDITOR`, `REVIEWER`, `VIEWER` (theo quyền) | Tạo bình luận neo vào `anchor_reference`. |
| `PATCH` | `/comments/{comment_id}` | Tác giả / `OWNER` | Sửa nội dung hoặc đóng (`RESOLVED`) bình luận. |
| `DELETE` | `/comments/{comment_id}` | Tác giả / `OWNER` | Xóa bình luận. |
| `GET` | `/drafts/{draft_id}/suggestions` | Member (`READ`) | Danh sách đề xuất chỉnh sửa trên dự thảo. |
| `POST` | `/drafts/{draft_id}/suggestions` | Collaborator có quyền đề xuất | Gửi đề xuất chỉnh sửa không ghi đè văn bản gốc. |
| `PATCH` | `/suggestions/{suggestion_id}` | `OWNER`, `EDITOR` | Chấp nhận (`ACCEPTED`) hoặc từ chối (`REJECTED`) đề xuất. |
| `GET` | `/drafts/{draft_id}/reviews` | Member (`READ`) | Lịch sử các lượt review dự thảo. |
| `POST` | `/drafts/{draft_id}/reviews` | `REVIEWER`, `OWNER` | Gửi quyết định review cho một `version_id` cụ thể. |
| `GET` | `/reviews/{review_id}` | Member (`READ`) | Chi tiết một biên bản review. |
| `POST` | `/drafts/{draft_id}/exports` | Member (`READ`) | Tạo job xuất dự thảo sang `DOCX` hoặc `PDF` (`202 Accepted`). |
| `GET` | `/exports/{export_id}` | Member (`READ`) | Kiểm tra trạng thái xuất tệp. |
| `GET` | `/exports/{export_id}/content` | Member (`READ`) | Tải tệp `DOCX`/`PDF` đã xuất. |

---

### Version 6 (`v6`) — Đề xuất Thay đổi, Phân tích Tác động & Tích hợp AI (Hoàn thiện toàn bộ SRS)

#### Mục tiêu & Tác nhân
- **Mục tiêu**: Hoàn thiện toàn bộ giá trị cốt lõi của LexImpact: ánh xạ từng thay đổi trong dự thảo về điều khoản gốc (`ProposedChange`), chạy **Legal Impact Analysis** 3 cấp (trực tiếp, viện dẫn ngược, gián tiếp nhiều bước), và tích hợp **AI Service** dưới cơ chế kiểm soát nghiêm ngặt của con người (*Human-in-the-Loop*).
- **Tác nhân bổ sung**: `AI Service` (`ACT-06`) phối hợp cùng `Legal Professional` và `Legal Data Curator`.

#### Phạm vi nghiệp vụ bổ sung
- **Liên kết thay đổi dự kiến (`ProposedChange` & `ProposedChangeTarget` — `BR-016`, `US-PRO-06`)**:
  - Gắn từ `draft_provision_id` với thao tác chuẩn (`INSERT | UPDATE | REPLACE | DELETE | SUSPEND | REINSTATE | REPEAL`), lý do (`reason`) và danh sách nhiều điều khoản đích (`ProposedChangeTarget`) thuộc văn bản chính thức. Phân biệt hoàn toàn với `LegalRelation` đã xác minh.
- **Phân tích tác động 3 cấp (`UC-15`, `FR-306..308`, `US-PRO-07`, `10.7`)**:
  - Khi người dùng kích hoạt phân tích trên một `DraftDocument`, `ProposedChange` hoặc `Provision` mục tiêu, hệ thống tổng hợp thành 3 nhóm:
    1. **Direct Relationship**: Quan hệ trực tiếp (sửa đổi, hướng dẫn, chi tiết hóa) gắn với mục tiêu.
    2. **Reverse Reference**: Các văn bản/điều khoản khác đang viện dẫn (`CITES`, `REFERS_TO`, `CROSS_REFERENCES`) hoặc phụ thuộc vào mục tiêu.
    3. **Transitive Impact**: Mở rộng gián tiếp qua đồ thị quan hệ (`depth`). Kết quả gián tiếp luôn gắn nhãn *"Cần rà soát"* (không tự kết luận thay đổi hiệu lực), cho phép người dùng xác nhận (`CONFIRMED_FOR_REVIEW`) hoặc loại bỏ (`DISMISSED`).
- **Tích hợp AI Service & AI Governance (`ACT-06`, `UC-13`, `UC-15`, `FR-310..312`, `FR-409`, `NFR-019`, `15.5`, `15.8`, `BR-018`, `UR-10`)**:
  - Cho phép chạy tác vụ AI bất đồng bộ: trích xuất cấu trúc/tham chiếu (`EXTRACT_STRUCTURE`), đề xuất quan hệ (`SUGGEST_RELATIONS`), đề xuất điều khoản chịu ảnh hưởng (`SUGGEST_IMPACT`), tóm tắt thay đổi giữa các phiên bản (`SUMMARIZE_DIFF`).
  - Bảo mật dữ liệu riêng: từ chối gửi tài liệu `PRIVATE` tới mô hình AI ngoài phạm vi cho phép (`15.5`, `15.8`).
  - Mọi kết quả AI (`AISuggestion`) bắt buộc lưu kèm **dẫn chứng nguồn**, `confidence_score`, `model_version`, thời điểm xử lý và khởi tạo ở trạng thái **`PROPOSED`**. AI **không bao giờ** tự ghi trực tiếp thành dữ liệu pháp lý `VERIFIED`; chỉ `Legal Data Curator` hoặc `Legal Professional` (theo phạm vi Workspace) mới có quyền xác nhận hoặc từ chối.

#### Resources mới bổ sung
| Resource | Vai trò & Ràng buộc chính |
|---|---|
| `ProposedChange` | Thay đổi dự kiến gắn với một `draft_provision_id` (`operation`, `reason`, `review_status`). |
| `ProposedChangeTarget` | Bảng nối N-N ánh xạ `change_id` → nhiều `target_provision_id` (thuộc văn bản chính thức, `target_role`). |
| `ImpactAnalysis` & `ImpactAnalysisItem` | Phiên bản phân tích tác động được lưu trữ (`source_type`: `DRAFT\|PROPOSED_CHANGE\|PROVISION`, `depth`, kết quả phân nhóm `DIRECT\|REVERSE_REFERENCE\|TRANSITIVE`, đường dẫn quan hệ, trạng thái rà soát của người dùng). |
| `AIJob` | Tác vụ xử lý AI bất đồng bộ (`job_type`, `scope_policy`, `model_version`, `status`, `created_at`). |
| `AISuggestion` | Đề xuất do AI sinh ra (`job_id`, `suggestion_type`, `payload`, `evidence_text`, `confidence_score`, `model_version`, `status`: `PROPOSED\|APPROVED\|REJECTED\|FLAGGED_ERROR`, `reviewed_by`). |

#### Endpoints bổ sung (`v6`)
| Method | Path | Actor / Quyền | Mô tả & Ghi chú thiết kế |
|---|---|---|---|
| `GET` | `/drafts/{draft_id}/proposed-changes` | Member (`READ`) | Danh sách `ProposedChange` của dự thảo. |
| `POST` | `/drafts/{draft_id}/proposed-changes` | `OWNER`, `EDITOR` | Tạo `ProposedChange` kèm `targets[]` trỏ tới điều khoản chính thức. |
| `GET` | `/proposed-changes/{change_id}` | Member (`READ`) | Chi tiết thay đổi dự kiến và danh sách `targets`. |
| `PATCH` | `/proposed-changes/{change_id}` | `OWNER`, `EDITOR`, `REVIEWER` | Sửa `operation`, `reason` hoặc `review_status`. |
| `DELETE` | `/proposed-changes/{change_id}` | `OWNER`, `EDITOR` | Xóa `ProposedChange`. |
| `POST` | `/proposed-changes/{change_id}/targets` | `OWNER`, `EDITOR` | Bổ sung thêm `target_provision_id` vào một `ProposedChange`. |
| `DELETE` | `/proposed-change-targets/{target_id}` | `OWNER`, `EDITOR` | Gỡ bỏ một mục tiêu khỏi `ProposedChange`. |
| `POST` | `/impact-analyses` | `PROFESSIONAL`, `CURATOR` | Khởi chạy phân tích tác động (`draft_id` / `change_id` / `provision_id`, tham số `max_depth`), lưu kết quả có thể truy xuất (`201`/`202`). |
| `GET` | `/impact-analyses/{analysis_id}` | Chủ sở hữu / `CURATOR` | Xem báo cáo tổng hợp phân tích tác động (`DIRECT`, `REVERSE_REFERENCE`, `TRANSITIVE`). |
| `GET` | `/impact-analyses/{analysis_id}/items` | Chủ sở hữu / `CURATOR` | Lọc từng mục chịu ảnh hưởng (`?impact_level=DIRECT\|REVERSE_REFERENCE\|TRANSITIVE&decision=`). |
| `PATCH` | `/impact-analysis-items/{item_id}` | `PROFESSIONAL`, `CURATOR` | Đánh dấu xác nhận cần rà soát hoặc loại bỏ khỏi kết quả phân tích. |
| `GET` | `/impact-analyses/{analysis_id}/graph` | Chủ sở hữu / `CURATOR` | Dữ liệu đồ thị cây tác động và đường dẫn quan hệ trực quan. |
| `POST` | `/ai-jobs` | `PROFESSIONAL`, `CURATOR`, `AI Service` | Gửi yêu cầu phân tích AI (`EXTRACT_STRUCTURE \| SUGGEST_RELATIONS \| SUGGEST_IMPACT \| SUMMARIZE_DIFF`), kiểm tra chính sách dữ liệu private trước khi chạy (`202 Accepted`). |
| `GET` | `/ai-jobs/{job_id}` | Người tạo / `CURATOR` | Theo dõi trạng thái job và `model_version` thực thi. |
| `GET` | `/ai-suggestions` | `PROFESSIONAL` (trong Workspace), `CURATOR` (kho chung) | Danh sách đề xuất AI (`?status=PROPOSED&suggestion_type=`). |
| `GET` | `/ai-suggestions/{suggestion_id}` | Theo phạm vi quyền | Xem chi tiết đề xuất, `evidence_text`, `confidence_score`, `model_version`. |
| `PATCH` | `/ai-suggestions/{suggestion_id}` | `CURATOR` (kho chung) / `OWNER`, `EDITOR` (Workspace) | Con người phê duyệt (`APPROVED` — tự sinh bản ghi `LegalRelation`/`ProposedChange` ở trạng thái phù hợp), từ chối (`REJECTED`) hoặc báo lỗi (`FLAGGED_ERROR`). |

---

## 3. Ma trận Truy vết Bao phủ SRS (Traceability Matrix)

Bảng dưới đây xác nhận toàn bộ các tác nhân (`ACT-01..06`), Use Cases (`UC-01..17`) và nhóm yêu cầu chức năng (`FR-*`) trong [SRS v1.1](./system-specification.md) đều đã được triển khai trọn vẹn sau khi hoàn thành `v6`:

| Thành phần SRS | Mã tham chiếu SRS | Phiên bản hoàn thiện |
|---|---|---|
| **Tác nhân (Actors)** | `ACT-05` Admin | `v0` (quản trị) → `v1` (nhập Profile/tài liệu) → `v3` (taxonomy) |
| | `ACT-01` Public Reader | `v1` (tra cứu cơ bản) → `v2` (điều khoản & hiệu lực) → `v3` (quan hệ & lịch sử) |
| | `ACT-04` Legal Data Curator | `v2` (kiểm duyệt văn bản & hiệu lực) → `v3` (xác minh quan hệ) → `v6` (duyệt đề xuất AI) |
| | `ACT-02` Legal Professional | `v4` (Workspace/Collection) → `v5` (Draft/Review) → `v6` (ProposedChange/Impact/AI) |
| | `ACT-03` Workspace Collaborator | `v4` (đọc/tải theo quyền) → `v5` (comment/suggestion/review) |
| | `ACT-06` AI Service | `v6` (trích xuất & đề xuất có kiểm soát con người) |
| **Use Cases** | `UC-17` | `v0` |
| | `UC-01` | `v1` (mở rộng đầy đủ điều khoản tại `v2`) |
| | `UC-02`, `UC-03`, `UC-16` | `v2` |
| | `UC-04`, `UC-13`, `UC-14` | `v3` (`UC-13` mở rộng tạo thủ công ở `v4`, đề xuất AI ở `v6`) |
| | `UC-05`, `UC-06`, `UC-07`, `UC-08` | `v4` |
| | `UC-09`, `UC-10`, `UC-11`, `UC-12` | `v5` |
| | `UC-15` | `v6` |
| **Nhóm Yêu cầu Chức năng** | `FR-001..014` (Public Repository) | `v1` (`FR-001,002,005,006,008`) → `v2` (`FR-003,004,007,011,012`) → `v3` (`FR-009,010,013,014`) |
| | `FR-401..409` (Data Management) | `v1` (`FR-401,402,404`) → `v2` (`FR-403,405..408`) → `v6` (`FR-409`) |
| | `FR-101..110` (Workspace) | `v4` |
| | `FR-201..213` (Draft Management) | `v5` |
| | `FR-301..312` (Relations & Impact) | `v3` (`FR-301..305`) → `v6` (`FR-306..312`) |
