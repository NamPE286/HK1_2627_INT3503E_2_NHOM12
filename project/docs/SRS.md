# SRS — LexIDE: Đặc tả Yêu cầu Nghiệp vụ (MVP)

**Môn học:** Kiến trúc Hướng dịch vụ (INT3503E_2) — Nhóm 12  
**Sản phẩm:** LexIDE — Nền tảng quản lý, soạn thảo và rà soát văn bản quy phạm pháp luật Việt Nam  
**Tài liệu liên quan:**
- **Hợp đồng API (Single Source of Truth cho toàn bộ route, HTTP method, schema, header & mã lỗi):** [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml)
- **Quyết định kiến trúc (ADRs):** [`DESIGN-DECISIONS.md`](./DESIGN-DECISIONS.md)
- **Phạm vi giới hạn hiện tại:** [`LIMITATIONS.md`](./LIMITATIONS.md)
- **Quy chuẩn dự án:** [`project/ai-rules/README.md`](../ai-rules/README.md)

> **Nguyên tắc tách biệt tài liệu:** Tài liệu này **chỉ đặc tả nghiệp vụ, tác nhân, quy tắc miền (domain rules), thực thể dữ liệu và phạm vi chức năng**. Toàn bộ đặc tả đường dẫn HTTP, tham số, payload JSON, status code và schema kỹ thuật được định nghĩa duy nhất tại [`openapi.yaml`](../backend/contracts/openapi.yaml).

---

## 1. Mục tiêu & Phạm vi MVP

### 1.1. Mục tiêu nghiệp vụ
LexIDE hỗ trợ người dùng soạn thảo và đối chiếu văn bản quy phạm pháp luật trong không gian làm việc cô lập (Workspace), tập trung vào 3 năng lực cốt lõi:
1. **Quản lý kho văn bản luật theo Workspace:** Lưu trữ văn bản hiện hành làm nền đối chiếu (`CORPUS`) và dự thảo đang biên tập (`DRAFT`), hỗ trợ nhập tệp `.txt`/`.docx` và lưu lịch sử phiên bản.
2. **Chuẩn hóa cấu trúc văn bản luật Việt Nam:** Tự động phân tách và lập mục lục theo phân cấp `Chương → Điều → Khoản → Điểm`, giúp điều hướng nhanh khi soạn thảo.
3. **Rà soát dự thảo bằng AI đơn giản (1 lời gọi đơn):** Cho phép người biên tập gửi nội dung dự thảo tới 1 dịch vụ AI bên ngoài trong một lời gọi đồng bộ duy nhất để nhận tóm tắt và danh sách nhận xét/gợi ý chỉnh sửa mang tính tham khảo.

### 1.2. Phạm vi trong MVP (In Scope) vs Ngoài phạm vi (Out of Scope)

| Trạng thái | Nhóm chức năng nghiệp vụ |
|---|---|
| **Đã triển khai** | Quản lý tài khoản & phiên đăng nhập an toàn (chống đăng ký trùng lặp, xoay vòng phiên làm mới, thu hồi khi phát hiện dùng lại token). |
| **Đã triển khai** | Quản lý đa không gian làm việc (Multi-Workspace), cô lập dữ liệu theo Workspace, gán vai trò thành viên (`OWNER`, `EDITOR`, `VIEWER`). |
| **Đã triển khai** | CRUD văn bản (`CORPUS`/`DRAFT`), tìm kiếm theo từ khóa/loại, phân trang danh sách, nhập tệp `.txt`/`.docx`, tự động tăng phiên bản & lưu lịch sử, tự động tách mục lục `Chương → Điều → Khoản → Điểm`. |
| **Đã triển khai** | Giao diện soạn thảo Web IDE (CodeMirror, cây Outline điều hướng dòng, xem lịch sử phiên bản, nhật ký phản hồi chuẩn hóa). |
| **Cần hoàn thiện (MVP)** | Thực thi chặt chẽ quyền chỉ đọc cho `VIEWER` trên mọi thao tác ghi văn bản và kích hoạt AI. |
| **Cần hoàn thiện (MVP)** | Tính năng **Rà soát dự thảo bằng AI (1 lời gọi đơn)** ở backend và hiển thị kết quả trên bảng vấn đề (`PROBLEMS`) của giao diện IDE. |
| **Ngoài phạm vi (Out of Scope)** | OCR/đọc tệp PDF, lưu trữ file nhị phân dài hạn (R2), hàng đợi xử lý nền (Queues), RAG/Vector DB, điều phối đa nhà cung cấp AI, đồ thị quan hệ/BFS nhiều tầng, quản lý hành vi/chế tài xử phạt chi tiết, crawler `vbpl.vn`, cộng tác thời gian thực (CRDT), tư vấn pháp lý vụ việc cụ thể. |

> **Giới hạn pháp lý:** LexIDE là công cụ hỗ trợ biên tập/tra cứu trong phạm vi môn học, **không thay thế** cơ sở dữ liệu văn bản pháp luật chính thức (`vbpl.vn`). Dữ liệu mẫu sử dụng trích đoạn ngắn từ văn bản công khai (như Nghị định giao thông đường bộ NĐ 100/2019/NĐ-CP, NĐ 168/2024/NĐ-CP) ghi rõ nguồn hoặc dữ liệu giả đánh dấu mẫu — không bịa số hiệu văn bản thật.

---

## 2. Tác nhân & Phân quyền (Actors & RBAC)

### 2.1. Tác nhân
- **Khách (Unauthenticated User):** Có thể đăng ký tài khoản, đăng nhập, làm mới phiên, đăng xuất và kiểm tra trạng thái sẵn sàng của hệ thống.
- **Thành viên Workspace (Authenticated User):** Mọi tài khoản có vai trò mức tài khoản mặc định là `DRAFTER` (có thể là `ADMIN`, `DRAFTER`, `VIEWER`). Tuy nhiên, **quyền thao tác trên tài nguyên bên trong một Workspace được quyết định bởi vai trò thành viên trong chính Workspace đó**:
  - **`OWNER`:** Toàn quyền trên Workspace (xem, xóa mềm Workspace, thêm/cập nhật vai trò thành viên) và toàn quyền trên văn bản, rà soát AI.
  - **`EDITOR`:** Toàn quyền đọc/tạo/sửa/xóa/nhập văn bản và kích hoạt rà soát AI trong Workspace; không được xóa Workspace hay quản lý thành viên.
  - **`VIEWER`:** Chỉ được xem thông tin Workspace, đọc văn bản, mục lục và lịch sử phiên bản; **không được thực hiện bất kỳ thao tác ghi hoặc kích hoạt AI nào**.
- **External AI Provider (Dịch vụ LLM bên ngoài):** Tiếp nhận nội dung văn bản từ backend qua 1 lời gọi đồng bộ và trả về nhận xét có cấu trúc; không truy cập trực tiếp cơ sở dữ liệu hay thông tin người dùng.

### 2.2. Ma trận phân quyền nghiệp vụ

| Nghiệp vụ | Khách | `VIEWER` | `EDITOR` | `OWNER` |
|---|:---:|:---:|:---:|:---:|
| Kiểm tra trạng thái hệ thống & khóa công khai xác thực | ✓ | ✓ | ✓ | ✓ |
| Đăng ký, đăng nhập, làm mới phiên, đăng xuất | ✓ | ✓ | ✓ | ✓ |
| Xem hồ sơ cá nhân, liệt kê & tạo Workspace mới | ✗ | ✓ | ✓ | ✓ |
| Xem chi tiết Workspace mà mình là thành viên | ✗ | ✓ | ✓ | ✓ |
| Xóa mềm Workspace & thêm/đổi vai trò thành viên | ✗ | ✗ | ✗ | ✓ |
| Xem danh sách, nội dung, mục lục & lịch sử phiên bản văn bản | ✗ | ✓ | ✓ | ✓ |
| Tạo, nhập tệp (`.txt`/`.docx`), cập nhật, xóa mềm văn bản | ✗ | ✗ *(cần khóa)* | ✓ | ✓ |
| Kích hoạt rà soát dự thảo bằng AI (1 lời gọi đơn) | ✗ | ✗ | ✓ | ✓ |

---

## 3. Thực thể Dữ liệu & Quy tắc Validation Nghiệp vụ

> Tài nguyên nghiệp vụ (Resource) được thiết kế theo nhu cầu sử dụng, tách biệt khỏi cấu trúc lưu trữ nội bộ: hệ thống **không bao giờ lộ** trường nhạy cảm hoặc nội bộ (`password_hash`, `password_salt`, `token_hash`, `deleted_at`) ra ngoài. Mọi khóa chính dùng UUID do server sinh (không lộ ID tự tăng).

### 3.1. Thực thể miền & Ràng buộc dữ liệu

| Thực thể | Thuộc tính nghiệp vụ chính | Ràng buộc & Quy tắc Validation |
|---|---|---|
| **User** *(Tài khoản)* | `id` (UUID), `email`, `full_name`, `role`, `created_at` | `email` đúng định dạng, chuẩn hóa chữ thường, **duy nhất toàn hệ thống**; mật khẩu ≥ 8 ký tự (băm PBKDF2 kèm salt); `full_name` 1–120 ký tự; `role` mặc định `DRAFTER`. |
| **RefreshToken** *(Phiên làm mới)* | `family_id`, `user_id`, `revoked`, `expires_at` | Lưu dạng SHA-256 hash; hạn 7 ngày (access token hạn 1 giờ); mỗi lần làm mới sẽ xoay vòng sang token mới. Nếu phát hiện token đã thu hồi bị dùng lại → **thu hồi ngay toàn bộ `family_id`**. |
| **Workspace** *(Không gian làm việc)* | `id` (UUID), `owner_user_id`, `name`, `status`, `created_at` | `name` 1–120 ký tự; `status ∈ {ACTIVE, DELETED}`; người tạo tự động là `OWNER`. |
| **WorkspaceMember** *(Thành viên)* | `workspace_id`, `user_id`, `member_role`, `created_at` | Duy nhất theo cặp `(workspace_id, user_id)`; `member_role ∈ {OWNER, EDITOR, VIEWER}` (mặc định `VIEWER` khi thêm mới); chỉ gán cho email tài khoản đã tồn tại. |
| **Document** *(Văn bản luật)* | `id` (UUIDv7), `workspace_id`, `title`, `kind`, `doc_number`, `doc_type`, `issuing_body`, `version`, `content`, `content_hash`, `article_count`, `clause_count`, `point_count`, `outline`, `created_at`, `updated_at` | Thuộc đúng 1 Workspace; `title` 1–300 ký tự; `kind ∈ {CORPUS, DRAFT}`; `doc_number` và `doc_type` tối đa 120 ký tự; `issuing_body` tối đa 200 ký tự; `content` bắt buộc không rỗng; từ khóa tìm kiếm `q` tối đa 200 ký tự; `change_note` (khi cập nhật) tối đa 500 ký tự; thao tác cập nhật phải thay đổi ít nhất 1 trường. |
| **DocumentVersion** *(Lịch sử phiên bản)* | `document_id`, `version`, `content`, `content_hash`, số lượng Điều/Khoản/Điểm, `outline`, `change_note`, `created_at` | Khóa duy nhất `(document_id, version)`; bản chụp bất biến (không ghi đè lịch sử cũ); `version` bắt đầu từ `1` và tăng tuần tự `+1` sau mỗi lần cập nhật. |
| **IdempotencyRecord** *(Chống lặp yêu cầu)* | `scope`, `idem_key`, `payload_hash`, `status_code`, `response_body` | Khóa duy nhất `(scope, idem_key)` cho các thao tác tạo tài nguyên quan trọng (đăng ký, tạo văn bản). Cùng key + cùng payload → trả lại kết quả đã lưu; cùng key + khác payload → từ chối xung đột. |
| **AIReviewResult** *(Kết quả rà soát AI — stateless)* | `document_id`, `version`, `reference_document_id`, `model`, `summary`, `issues[]` (`severity`, `category`, `location`, `line`, `message`, `suggestion`), `reviewed_at` | Không lưu bảng lịch sử phức tạp trong MVP. `severity ∈ {ERROR, WARNING, INFO}`; `category ∈ {STRUCTURE, AMBIGUITY, CONFLICT, DRAFTING}`. |

### 3.2. Quy tắc miền cốt lõi (Domain Rules)

1. **Cô lập Workspace (Tenant Isolation):**
   - Mọi truy vấn và thao tác trên văn bản đều bắt buộc nằm trong ngữ cảnh một Workspace cụ thể mà người dùng là thành viên.
   - Người dùng không thuộc Workspace bị từ chối truy cập; văn bản thuộc Workspace khác không bao giờ bị lộ. Hai Workspace khác nhau được phép lưu cùng một `doc_number`.
2. **Vòng đời & Chuyển trạng thái (Lifecycle & Transitions):**
   - **Workspace:** `ACTIVE → DELETED` (xóa mềm, chỉ `OWNER` thực hiện; Workspace đã `DELETED` không còn truy cập được và không khôi phục trong MVP).
   - **Document:** Phân loại `DRAFT` (dự thảo đang soạn) hoặc `CORPUS` (văn bản nền). Xóa văn bản là **xóa mềm** (`deleted_at`); bản ghi đã xóa mềm bị loại khỏi mọi truy vấn thường và gọi lại sẽ báo không tồn tại.
   - **Versioning:** Mọi lần cập nhật văn bản đều tăng `version`, tính lại mã băm SHA-256 `content_hash` và cập nhật lại mục lục `outline` nếu nội dung thay đổi, đồng thời ghi thêm bản chụp vào lịch sử phiên bản.
3. **Cấu trúc văn bản quy phạm pháp luật Việt Nam:**
   - Hệ thống tự động tách cây phân cấp 4 cấp: `Chương` (`CHAPTER` — số La Mã `I, II, III...` hoặc số) → `Điều` (`ARTICLE` — `1, 2, 3...` liên tục toàn văn bản) → `Khoản` (`CLAUSE` — `1., 2., 3....` nằm trong Điều) → `Điểm` (`POINT` — `a), b), c), d), đ)...` theo bảng chữ cái tiếng Việt, không gồm `f, j, w, z`, nằm trong Khoản).
   - Mỗi nút trong cây lưu phạm vi dòng (`start_line`, `end_line`) để hỗ trợ nhảy dòng chính xác trên trình soạn thảo.
4. **Quy tắc nhập tệp (`.txt` / `.docx`):**
   - Chỉ chấp nhận định dạng `.txt` và `.docx`.
   - Nội dung trích xuất sau khi đọc tệp không được rỗng; với `.docx`, tệp XML `word/document.xml` sau giải nén không được vượt quá **10 MB** (ngăn chặn tấn công zip bomb).
5. **Giới hạn & Hạn mức (Quotas & Limits):**
   - Giới hạn tần suất chung: **300 yêu cầu / 60 giây / IP**.
   - Phân trang danh sách: mặc định **20** bản ghi/trang, tối đa **100** bản ghi/trang.
   - Rà soát AI (MVP): độ dài nội dung văn bản gửi AI tối đa **30.000 ký tự**, yêu cầu/hướng dẫn bổ sung tối đa **500 ký tự**, thời gian chờ tối đa phía server **15 giây**.

---

## 4. Yêu cầu Chức năng (Functional Requirements)

> Trạng thái: `[ĐÃ TRIỂN KHAI]` = đã chạy hoàn chỉnh trên hệ thống; `[CẦN HOÀN THIỆN MVP]` = hạng mục còn lại cho mốc hoàn thiện môn học.

### FR-01 — Trạng thái hệ thống & Khám phá dịch vụ `[ĐÃ TRIỂN KHAI]`
- Cung cấp thông tin cơ bản của dịch vụ, kiểm tra sống (liveness), kiểm tra sẵn sàng hạ tầng lưu trữ/khóa ký (readiness) và công bố khóa công khai xác thực token.

### FR-02 — Định danh & Quản lý phiên `[ĐÃ TRIỂN KHAI]`
- Cho phép đăng ký tài khoản mới (hỗ trợ chống lặp thao tác khi gửi lại cùng yêu cầu), đăng nhập lấy cặp token truy cập/làm mới, làm mới phiên có cơ chế xoay vòng và phát hiện dùng lại token, đăng xuất thu hồi phiên, và xem hồ sơ cá nhân.
- Lỗi đăng nhập luôn trả thông báo trung tính (không tiết lộ email có tồn tại hay không).

### FR-03 — Quản lý Workspace & Phân quyền thành viên `[ĐÃ TRIỂN KHAI + CẦN HOÀN THIỆN MVP]`
- `[ĐÃ TRIỂN KHAI]` Tạo Workspace (người tạo là `OWNER`), liệt kê các Workspace người dùng tham gia (có phân trang), xem chi tiết Workspace, xóa mềm Workspace (`OWNER`), và thêm/cập nhật vai trò thành viên (`OWNER`, `EDITOR`, `VIEWER`) theo email.
- `[CẦN HOÀN THIỆN MVP]` Khóa toàn bộ thao tác tạo/sửa/xóa/nhập văn bản và kích hoạt AI đối với thành viên mang vai trò `VIEWER`.

### FR-04 — Kho Văn bản Luật & Nhập tệp `[ĐÃ TRIỂN KHAI]`
- Tạo văn bản mới (`CORPUS` hoặc `DRAFT`, hỗ trợ chống lặp thao tác), liệt kê văn bản trong Workspace với bộ lọc theo loại (`kind`), tìm kiếm từ khóa (`q` theo tiêu đề/số hiệu) và phân trang.
- Xem chi tiết văn bản (kèm nội dung và cây mục lục), xóa mềm văn bản.
- Nhập văn bản trực tiếp từ tệp `.txt` hoặc `.docx` kèm metadata (`title`, `kind`, và tùy chọn `doc_number`, `doc_type`, `issuing_body`).

### FR-05 — Soạn thảo, Phiên bản & Tách Mục lục `[ĐÃ TRIỂN KHAI]`
- Cập nhật metadata và/hoặc nội dung văn bản kèm ghi chú thay đổi (`change_note`), tự động tăng `version`, tính lại `content_hash` và tái tạo cây mục lục `Chương → Điều → Khoản → Điểm`.
- Xem danh sách lịch sử phiên bản của văn bản và truy xuất cây mục lục theo phiên bản chỉ định.
- Trên giao diện Web IDE: mở nhiều tab văn bản, chỉnh sửa có đánh số dòng, lưu nhanh (`Ctrl+S`), bấm vào mục lục để nhảy tới đúng dòng tương ứng, xem danh sách phiên bản và nhật ký giao tiếp lỗi/thành công.

### FR-06 — Rà soát Dự thảo bằng AI (1 lời gọi đơn — MVP) `[CẦN HOÀN THIỆN MVP]`
- **Đầu vào nghiệp vụ:**
  - Văn bản đích thuộc Workspace hiện tại (yêu cầu quyền `OWNER` hoặc `EDITOR`).
  - Tùy chọn: `instruction` (yêu cầu rà soát ngắn ≤ 500 ký tự, ví dụ "kiểm tra tính rõ ràng và mâu thuẫn mức phạt") và tối đa **1** văn bản nền `reference_document_id` thuộc cùng Workspace để đối chiếu (không được trùng với chính văn bản đang rà soát).
- **Luồng xử lý đơn giản (1 API call):**
  1. Backend xác thực quyền, tải nội dung văn bản (và văn bản đối chiếu nếu có), kiểm tra giới hạn độ dài (≤ 30.000 ký tự).
  2. Gửi **đúng 1 lời gọi HTTP đồng bộ** tới 1 dịch vụ LLM bên ngoài (cấu hình qua biến môi trường secret, timeout 15 giây) yêu cầu trả về kết quả rà soát có cấu trúc.
  3. Chuẩn hóa phản hồi trả trực tiếp về client gồm `document_id`, `version`, `reference_document_id`, `model`, `summary`, `issues[]` (mỗi mục gồm `severity`, `category`, `location`/`line` nếu có, `message`, `suggestion`) và `reviewed_at`.
- **Xử lý lỗi & An toàn nghiệp vụ:**
  - Không dùng hàng đợi, không chạy pipeline nền nhiều bước, không điều phối đa nhà cung cấp AI, không lưu bảng kết quả phức tạp.
  - Nếu dịch vụ AI bên ngoài lỗi, hết thời gian chờ hoặc chưa cấu hình khóa API → trả lỗi dịch vụ tạm thời rõ ràng theo chuẩn lỗi thống nhất, **không làm gián đoạn** các chức năng soạn thảo và quản lý văn bản.
  - AI chỉ đưa ra gợi ý tham khảo; **không tự động ghi đè** nội dung văn bản gốc.
- **Tích hợp giao diện:** Người dùng kích hoạt rà soát ngay trên IDE; kết quả hiển thị trong tab `PROBLEMS` (nhấp vào mục có số dòng để nhảy tới vị trí tương ứng trên trình soạn thảo).

---

## 5. Yêu cầu Phi chức năng Cốt lõi (NFRs)

- **Bảo mật:** Xác thực stateless bằng token ký bất đối xứng; mật khẩu băm kèm salt; cô lập dữ liệu tuyệt đối theo Workspace; chặn ghi đối với `VIEWER`; kiểm tra đầu vào nghiêm ngặt tại biên; không lưu bí mật (API key/secret) trong mã nguồn.
- **Chuẩn hóa dịch vụ SOA:** Thiết kế Contract-First theo [`openapi.yaml`](../backend/contracts/openapi.yaml); mọi lỗi trả về thống nhất theo chuẩn RFC 9457 (`application/problem+json`) kèm mã truy vết `X-Correlation-Id`; hỗ trợ chống lặp thao tác (`Idempotency-Key`) và giới hạn tần suất (rate limiting).
- **Khả năng quan sát & Kiểm thử:** Ghi log có cấu trúc theo từng yêu cầu gắn mã truy vết; đảm bảo kiểm thử tự động kiểm tra kiến trúc tầng, kiểm thử đối chiếu hợp đồng OpenAPI và kiểm thử luồng nghiệp vụ đầu-cuối.
- **Tách biệt lỗi dịch vụ ngoài:** Sự cố ở dịch vụ AI bên ngoài được cô lập hoàn toàn, không ảnh hưởng độ ổn định của các nghiệp vụ quản lý và soạn thảo văn bản.
