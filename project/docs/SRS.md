# SRS — LexIDE SOA: Nền tảng Soạn thảo Văn bản Luật, Nối Lược đồ Điều khoản & Phát hiện Lỗ hổng

**Phiên bản:** 2.0 (Tối ưu cho môn Kiến trúc Hướng dịch vụ — INT3503E_2, Nhóm 12)  
**Sản phẩm:** LexIDE SOA (`lexide-backend` + `lexide-frontend` trên Cloudflare Workers)  
**Tài liệu tham chiếu gốc:** `INT3011E_6/docs/srs.md` & `INT3011E_6/docs/lexide.md`  
**Tập dữ liệu mẫu tham chiếu:** Quy định xử phạt vi phạm hành chính giao thông đường bộ Việt Nam (NĐ 100/2019/NĐ-CP, NĐ 123/2021/NĐ-CP, NĐ 168/2024/NĐ-CP, TT 73/2024/TT-BCA và Dự thảo mẫu)

---

## Mục lục

1. [Mục tiêu hệ thống & Tinh gọn từ INT3011E_6](#1-mục-tiêu-hệ-thống--tinh-gọn-từ-int3011e_6)
2. [Phạm vi hệ thống](#2-phạm-vi-hệ-thống)
3. [Tác nhân & Ma trận Phân quyền (Actors & RBAC)](#3-tác-nhân--ma-trận-phân-quyền-actors--rbac)
4. [Định nghĩa Miền nghiệp vụ (Domain Definitions)](#4-định-nghĩa-miền-nghiệp-vụ-domain-definitions)
5. [Kiến trúc Hệ thống theo Chuẩn SOA](#5-kiến-trúc-hệ-thống-theo-chuẩn-soa)
6. [Yêu cầu Chức năng (Functional Requirements)](#6-yêu-cầu-chức-năng-functional-requirements)
7. [Mô hình Dữ liệu & Tiến hóa Schema D1](#7-mô-hình-dữ-liệu--tiến-hóa-schema-d1)
8. [Đặc tả Hợp đồng API RESTful Chuẩn SOA (OpenAPI 3.1)](#8-đặc-tả-hợp-đồng-api-restful-chuẩn-soa-openapi-31)
9. [Yêu cầu Giao diện Người dùng (LexIDE VS Code Style)](#9-yêu-cầu-giao-diện-người-dùng-lexide-vs-code-style)
10. [Yêu cầu Phi chức năng (Non-Functional Requirements)](#10-yêu-cầu-phi-chức-năng-non-functional-requirements)
11. [Chiến lược Kiểm thử, CI/CD & Tiêu chí Nghiệm thu](#11-chiến-lược-kiểm-thử-cicd--tiêu-chí-nghiệm-thu)
12. [Kịch bản Demo End-to-End cho Bảo vệ Môn SOA](#12-kịch-bản-demo-end-to-end-cho-bảo-vệ-môn-soa)

---

## 1. Mục tiêu hệ thống & Tinh gọn từ INT3011E_6

### 1.1. Mục tiêu nghiệp vụ

**LexIDE SOA** là nền tảng hỗ trợ soạn thảo văn bản quy phạm pháp luật (dự thảo Luật, Nghị định, Thông tư) trên giao diện phong cách VS Code, được thiết kế theo **Kiến trúc Hướng dịch vụ (SOA)** và **Contract-First (OpenAPI 3.1)**, tập trung vào 3 trụ cột nghiệp vụ cốt lõi:

1. **Hỗ trợ soạn thảo văn bản luật có cấu trúc:** Quản lý kho văn bản nền (`CORPUS`) và dự thảo (`DRAFT`) theo từng Workspace cô lập; hỗ trợ nhập tệp `.txt`/`.docx`, tách cấu trúc tự động theo cây `Chương → Điều → Khoản → Điểm`, lưu lịch sử phiên bản (`v1 → v2 → ...`) và điều hướng nhanh trên IDE.
2. **Nối lược đồ quan hệ tới cấp điều khoản & Phân tích tác động:** Cho phép nối quan hệ pháp lý có hướng ở cả cấp văn bản (`document_relations`) và cấp từng Điều/Khoản/Điểm (`provision_relations`), kết hợp phân tích phạm vi tác động tất định (trực tiếp 1-hop và dây chuyền BFS 2–5 tầng).
3. **Phát hiện lỗ hổng lai (Tất định + AI gọn):** Kết hợp bộ 12 quy tắc kiểm định tĩnh tất định (chạy tức thì, 0 token) với 1 lời gọi AI có cấu trúc để phát hiện kẽ hở, mơ hồ ngữ cảnh và xung đột ngầm; đồng thời AI chỉ hỗ trợ thêm việc gợi ý nối lược đồ với cơ chế **Human-in-the-loop** và **Graceful Degradation** khi dịch vụ AI gián đoạn.

> **North-star question:** Khi nhà soạn luật biên tập một dự thảo trong Workspace, hệ thống có thể giúp họ chuẩn hóa cấu trúc Điều/Khoản/Điểm, nối chính xác quan hệ tác động tới từng điều khoản liên quan (thủ công hoặc AI gợi ý), và phát hiện sớm lỗ hổng logic/ngữ nghĩa một cách minh bạch, giải thích được theo chuẩn SOA hay không?

### 1.2. Bảng đối chiếu tinh gọn `INT3011E_6` → `LexIDE SOA`

Để phù hợp với phạm vi môn **Kiến trúc Hướng dịch vụ (INT3503E_2)** và giữ vững phần đã triển khai ổn định trên nhánh `main`, tài liệu này phân tách rõ các thành phần từ dự án tham chiếu `INT3011E_6`:

| Nhóm tính năng trong `INT3011E_6` | Quyết định trong `LexIDE SOA` | Lý do tối ưu cho môn SOA |
|---|---|---|
| Auth, Multi-Workspace, CRUD Documents, Versioning, Import `.txt`/`.docx`, Outline Parser | **Giữ nguyên & đã implement** | Đã chạy end-to-end trên Cloudflare Workers + D1 + KV, pass Redocly lint, AJV contract tests và Newman. |
| Giao diện VS Code IDE (SvelteKit 2 + CodeMirror 6 + Output/Problems/Versions) | **Giữ nguyên & mở rộng nhẹ** | Giữ trải nghiệm IDE trực quan, bổ sung chế độ xem/nối lược đồ và highlight lỗ hổng. |
| Soát logic luật & Lỗ hổng tĩnh (16 quy tắc) | **Tái thiết kế tinh gọn (12 quy tắc)** | Giữ các quy tắc thiết yếu (kết cấu, dẫn chiếu, chu trình đồ thị, ngưỡng số, thời gian); loại bỏ quy tắc phụ thuộc `Sanction`/`RuleLineage`. |
| Lược đồ quan hệ 2 cấp (Document + Provision) & Impact Scope BFS | **Tái thiết kế tinh gọn** | Nối trực tiếp tới `provisions` ổn định theo `provision_key`, phân tích tác động 100% tất định qua BFS. |
| AI hỗ trợ nối lược đồ & phát hiện lỗ hổng | **Tái thiết kế thành 1-call External LLM Adapter** | AI chỉ làm đúng 2 việc: gợi ý cạnh (`SUGGESTED`) và phát hiện lỗ hổng ngữ nghĩa (`AI_*`), có Anti-Hallucination Gate & `DEGRADED` fallback. |
| PDF LLM OCR/page-by-page, R2, Queues 6-stage preprocessing | **Loại bỏ hoàn toàn** | Tránh phụ thuộc R2/Queues phức tạp; giữ đúng kiến trúc **2 Workers** đơn giản, dễ demo & kiểm thử. |
| VBPL Web Crawler & Reverse Corpus Discovery | **Loại bỏ hoàn toàn** | Ngoài phạm vi bài toán SOA; dữ liệu nền được nạp trực tiếp qua API/Import `.txt`/`.docx`. |
| MCP Vocabulary Registry (`get_vocab_snapshot`, `add_vocab`) | **Loại bỏ hoàn toàn** | Giảm độ phức tạp giao thức AI nội bộ không cần thiết cho phạm vi môn học. |
| TrafficViolation Identity, Behavior Signature, RuleLineage, Sanction/SanctionEffect, As-of History | **Loại bỏ hoàn toàn** | Cắt bỏ toàn bộ nghiệp vụ R&D trích xuất hành vi/chế tài chuyên sâu. |
| AI Q&A Chat (`/api/ask`), Vector/Embedding RAG, Lean 4 Prover, Multi-tier Gemini Decisions, Run & Debug, Research Evaluation (Mục 14–15) | **Loại bỏ hoàn toàn** | Tập trung 100% vào hợp đồng dịch vụ SOA, tính đúng đắn API, bảo mật, resilience và demo trực tiếp. |

---

## 2. Phạm vi hệ thống

### 2.1. In Scope

1. **Xác thực & Quản lý phiên SOA:** Đăng ký (`Idempotency-Key`), đăng nhập, cấp phát RS256 JWT + JWKS (`/.well-known/jwks.json`), xoay vòng `refresh_token` có phát hiện dùng lại (family revocation), đăng xuất.
2. **Đa không gian làm việc & Phân quyền (Multi-Workspace RBAC):** Tạo, liệt kê, xem, xóa mềm Workspace; quản lý thành viên với 3 vai trò `OWNER | EDITOR | VIEWER`; cô lập dữ liệu tuyệt đối theo `X-Workspace-Id`.
3. **Kho văn bản & Hỗ trợ soạn thảo có cấu trúc:** CRUD văn bản (`CORPUS` / `DRAFT`), nhập `.txt`/`.docx`, tự động tách cây `Chương → Điều → Khoản → Điểm`, lưu lịch sử phiên bản, lập chỉ mục bảng `provisions` với `provision_key` ổn định.
4. **Nối lược đồ tới cấp điều khoản & Phân tích tác động:** CRUD cạnh quan hệ cấp văn bản và cấp điều khoản; phân tích phạm vi tác động tất định (trực tiếp + BFS đa tầng).
5. **AI hỗ trợ nối lược đồ & phát hiện lỗ hổng:** Gợi ý cạnh quan hệ (`SUGGESTED` chờ duyệt) và phân tích lỗ hổng lai (12 quy tắc tĩnh + 1-call AI ngữ nghĩa có Grounding Gate và chế độ `DEGRADED`).
6. **Chuẩn hóa kỹ thuật SOA:** Hợp đồng OpenAPI 3.1 là nguồn sự thật, lỗi chuẩn RFC 9457 `application/problem+json`, `X-Correlation-Id`, phân trang cursor, rate limiting, kiểm thử hợp đồng AJV, Postman/Newman và CI/CD.

### 2.2. Out of Scope

- Đọc/OCR tệp PDF bằng LLM, lưu trữ R2, xử lý bất đồng bộ qua Cloudflare Queues.
- Thu thập dữ liệu tự động (crawler) từ `vbpl.vn` hoặc cổng thông tin khác.
- Trích xuất hành vi vi phạm (`TrafficViolation`), `RuleLineage`, `SanctionEffect`, truy vấn lịch sử `as-of`, từ điển MCP Vocabulary.
- Hỏi đáp AI tự do (`/api/ask`), Vector/RAG embedding, chứng minh toán học Lean 4, Tòa án giả lập.
- Đánh giá mô hình nghiên cứu (Precision/Recall/F1, Ablation baselines).

---

## 3. Tác nhân & Ma trận Phân quyền (Actors & RBAC)

### 3.1. Phân biệt vai trò hệ thống và vai trò Workspace

- **Vai trò mức tài khoản (`users.role`):** `ADMIN | DRAFTER | VIEWER` (mặc định khi đăng ký là `DRAFTER`). Dùng để nhận diện loại tài khoản trong JWT claims.
- **Vai trò mức Workspace (`workspace_members.member_role`):** `OWNER | EDITOR | VIEWER`. Là căn cứ **quyết định quyền truy cập tài nguyên** trong từng Workspace qua header `X-Workspace-Id`.
  - **OWNER:** Toàn quyền quản lý Workspace (xóa Workspace, thêm/đổi vai trò thành viên) và toàn quyền trên văn bản, lược đồ, phân tích.
  - **EDITOR:** Được tạo/sửa/xóa văn bản, import file, nối/xóa cạnh lược đồ, duyệt gợi ý AI, chạy phân tích lỗ hổng. Không được xóa Workspace hoặc quản lý thành viên.
  - **VIEWER:** Chỉ được đọc danh sách, xem nội dung văn bản, xem outline, xem phiên bản, xem lược đồ, xem báo cáo tác động và kết quả phân tích. **Mọi thao tác ghi (`POST`/`PUT`/`PATCH`/`DELETE`) của `VIEWER` phải bị chặn với `403 Forbidden`.**
- **System / External AI Provider:** Thực thi kiểm định tĩnh tất định trong Worker và gọi External LLM API qua HTTP adapter khi người dùng kích hoạt gợi ý nối lược đồ hoặc phân tích lỗ hổng.

### 3.2. Ma trận Phân quyền (RBAC Matrix)

| Nhóm API / Thao tác | Chưa đăng nhập | `VIEWER` | `EDITOR` | `OWNER` |
|---|---|---|---|---|
| `GET /healthz`, `/ready`, `/.well-known/jwks.json` | Cho phép | Cho phép | Cho phép | Cho phép |
| `POST /api/v1/auth/register`, `login`, `refresh`, `logout` | Cho phép | Cho phép | Cho phép | Cho phép |
| `GET /api/v1/auth/me`, `GET/POST /api/v1/workspaces` | `401` | Cho phép | Cho phép | Cho phép |
| `GET /api/v1/workspaces/{id}` | `401` | Cho phép | Cho phép | Cho phép |
| `DELETE /api/v1/workspaces/{id}`, `POST .../members` | `401` | `403` | `403` | Cho phép |
| `GET /api/v1/documents*`, `/graph`, `/impact`, `/analyses*` | `401` | Cho phép | Cho phép | Cho phép |
| `POST/PUT/DELETE /api/v1/documents*` (soạn thảo, import) | `401` | `403` | Cho phép | Cho phép |
| `POST/PATCH/DELETE` cạnh lược đồ & duyệt gợi ý AI | `401` | `403` | Cho phép | Cho phép |
| `POST .../relations/suggest`, `POST .../analyze` (kích hoạt AI) | `401` | `403` | Cho phép | Cho phép |

---

## 4. Định nghĩa Miền nghiệp vụ (Domain Definitions)

### 4.1. Workspace & Membership
- `Workspace` là không gian dự án độc lập. Mọi tài nguyên văn bản, điều khoản, cạnh quan hệ và kết quả phân tích đều gắn `workspace_id`.
- Truy cập Workspace mà người dùng không phải thành viên trả về `403 Forbidden` (RFC 9457).

### 4.2. Legal Document & Document Version
- `LegalDocument` có `kind`: `CORPUS` (văn bản hiện hành làm nền đối chiếu) hoặc `DRAFT` (dự thảo đang soạn).
- Mỗi lần cập nhật nội dung (`PUT /api/v1/documents/{documentId}`) tự động tăng `version` (`1 → 2 → ...`), tính `content_hash` (SHA-256), tách lại cây `outline` và lưu bản chụp vào `document_versions`.
- Metadata mở rộng tùy chọn phục vụ kiểm định thời gian và vòng đời: `issued_date` (`YYYY-MM-DD`), `effective_date` (`YYYY-MM-DD`), `lifecycle_status` (`DRAFT | ACTIVE | AMENDED | REPLACED | REPEALED`).

### 4.3. Provision (Điều khoản có định danh ổn định)
- Đơn vị pháp lý được tách tự động từ nội dung văn bản theo cấu trúc cây: `CHAPTER` (Chương) → `SECTION` (Mục) → `ARTICLE` (Điều) → `CLAUSE` (Khoản) → `POINT` (Điểm).
- Mỗi node có khóa đường dẫn chuẩn hóa `provision_key` (ví dụ: `dieu-6`, `dieu-6/khoan-2`, `dieu-6/khoan-2/diem-a`), `start_line`, `end_line` và `raw_text`.
- **Quy tắc ổn định ID:** Khi cập nhật nội dung văn bản (`PUT`), hệ thống đồng bộ bảng `provisions` theo `(document_id, provision_key)`. Các điều khoản giữ nguyên `provision_key` sẽ **giữ nguyên `id`** để không làm gãy các cạnh `provision_relations` đang trỏ tới.

### 4.4. Document Relation (Quan hệ cấp văn bản)
- Cạnh có hướng `source_document_id → target_document_id` trong cùng Workspace.
- `relation_type`: `AMENDS` (sửa đổi), `SUPPLEMENTS` (bổ sung), `REPLACES` (thay thế), `REPEALS` (bãi bỏ), `REFERENCES` (dẫn chiếu), `GUIDES` (hướng dẫn), `LEGAL_BASIS` (căn cứ pháp lý).
- Thuộc tính quản trị: `source` (`MANUAL | AI_SUGGESTED`), `status` (`ACCEPTED | SUGGESTED | REJECTED`), `evidence_text`, `confidence` (`0.0–1.0`, nullable nếu thủ công).

### 4.5. Provision Relation (Quan hệ cấp điều khoản)
- Cạnh có hướng `source_provision_id → target_provision_id` nối trực tiếp từ Điều/Khoản/Điểm của văn bản nguồn tới Điều/Khoản/Điểm của văn bản đích (hoặc cùng văn bản).
- `relation_type`: `AMENDS`, `SUPPLEMENTS`, `REPLACES`, `REPEALS`, `REFERENCES`.
- Hỗ trợ cờ `broken_target` (`0 | 1`): nếu một điều khoản đích bị xóa khi người dùng sửa văn bản đích, cạnh vẫn được giữ lại và đánh dấu `broken_target = 1` để bộ kiểm định báo lỗi `REF_BROKEN_INTERNAL` / `GRAPH_BROKEN_TARGET` thay vì xóa âm thầm.

### 4.6. Impact Scope Report
- Báo cáo tất định (0 AI) cho một văn bản nguồn:
  - `direct_impacts`: các văn bản chịu tác động trực tiếp (tầng 1) qua `AMENDS | SUPPLEMENTS | REPLACES | REPEALS`.
  - `indirect_impacts`: các văn bản chịu tác động dây chuyền (tầng 2..`max_depth`, tối đa 5) qua duyệt BFS ngược trên các cạnh `GUIDES | LEGAL_BASIS | REFERENCES | AMENDS | SUPPLEMENTS`, kèm `impact_path`.
  - `affected_provisions`: danh sách điều khoản liên quan trực tiếp từ `provision_relations`.
  - `unresolved_citations`: số hiệu văn bản được nhắc trong nội dung nhưng chưa tồn tại trong Workspace.

### 4.7. Analysis Run & Flaw Finding
- `AnalysisRun` lưu một lần chạy kiểm định cho `(document_id, content_hash)` với `ai_status`: `COMPLETED` (đủ 2 lớp), `DEGRADED` (chỉ có Lớp 1 tất định do AI lỗi/timeout/chưa cấu hình), hoặc `SKIPPED` (`include_ai=false`).
- `AnalysisFinding` là từng lỗ hổng phát hiện được: `source` (`STATIC_RULE | AI_SEMANTIC`), `category` (`STRUCTURE | REFERENCE_GRAPH | QUANTITATIVE | DRAFTING_BASIC | AI_LOOPHOLE | AI_AMBIGUITY | AI_CONFLICT`), `severity` (`ERROR | WARNING | INFO`), `rule_code`, `provision_id` (nullable), `start_line`, `end_line`, `quote`, `message`, `suggestion`.

---

## 5. Kiến trúc Hệ thống theo Chuẩn SOA

### 5.1. Ánh xạ 8 nguyên lý thiết kế SOA

| Nguyên lý SOA | Cách `LexIDE SOA` hiện thực hóa |
|---|---|
| **Standardized Service Contract** | `project/backend/contracts/openapi.yaml` (OpenAPI 3.1) là nguồn sự thật duy nhất; kiểm tra tự động bằng `@redocly/cli` và AJV contract tests. |
| **Service Loose Coupling** | Frontend (`lexide-frontend`) chỉ giao tiếp với Backend (`lexide-backend`) qua HTTP REST + `/config.json`; Backend tách rời External AI Provider qua HTTP Adapter. |
| **Service Abstraction** | Client không biết chi tiết D1 SQL, KV JWKS hay prompt LLM; mọi lỗi đều chuẩn hóa qua RFC 9457 `application/problem+json`. |
| **Service Statelessness** | Xác thực API hoàn toàn stateless bằng RS256 JWT + JWKS cache trong KV; không lưu session state trong bộ nhớ Worker. |
| **Service Reusability** | Các module nghiệp vụ (`outline.ts`, `problem.view.ts`, `guards.ts`) dùng chung cho nhiều endpoint; API phục vụ đồng thời Web IDE, Postman và script tự động. |
| **Service Autonomy & Fault Isolation** | Rate limiter bảo vệ Worker; External AI lỗi/timeout được cô lập hoàn toàn nhờ cơ chế **Graceful Degradation (`DEGRADED`)**, không làm sập luồng kiểm định tĩnh. |
| **Service Discoverability** | Cung cấp `GET /` (service metadata), `GET /healthz`, `GET /ready`, `GET /.well-known/jwks.json` và tài liệu OpenAPI 3.1. |
| **Service Composability** | Luồng `POST /analyze` kết hợp kết quả từ `Document Service` + `Graph Service` + `Static Linter` + `AI Adapter` thành một báo cáo thống nhất. |

### 5.2. Kiến trúc Dịch vụ Logic & Triển khai Vật lý (2 Workers)

Theo **ADR-01, ADR-02, ADR-03** (`project/docs/DESIGN-DECISIONS.md`), hệ thống tổ chức **5 Logical Services** bên trong **1 Backend Worker (`lexide-backend`)** theo mô hình **Modular Monolith MVC**, kết hợp **1 Frontend Worker (`lexide-frontend`)**:

```mermaid
flowchart LR
    User["Nguoi dung / Trinh duyet"] --> FE["Frontend Worker - lexide-frontend (SvelteKit 2 + CodeMirror 6)"]
    FE -->|"REST JSON + Bearer RS256 + X-Workspace-Id"| BE["Backend Worker - lexide-backend (Hono Modular Monolith MVC)"]
    BE -->|"SQL (models/)"| D1["Cloudflare D1 (lexide-backend-db)"]
    BE -->|"JWKS + Cache"| KV["Cloudflare KV"]
    BE -->|"Rate Limit (300 req/60s)"| RL["Cloudflare RATE_LIMITER"]
    BE -->|"HTTPS 1-call JSON (timeout 12s)"| AI["External LLM Provider (Optional / Degradable)"]
```

- **5 Logical Services trong `lexide-backend`:**
  1. `System Service`: `/`, `/healthz`, `/ready`, `/.well-known/jwks.json`.
  2. `Identity Service`: `/api/v1/auth/*` (RS256 JWT, refresh rotation, reuse detection).
  3. `Workspace Service`: `/api/v1/workspaces*` (multi-tenant isolation, RBAC membership).
  4. `Document & Drafting Service`: `/api/v1/documents*` (CRUD, `.txt`/`.docx` import, versioning, `provisions` indexing).
  5. `Graph & Flaw Analysis Service`: `/api/v1/documents/*/relations*`, `/api/v1/graph`, `/api/v1/documents/*/impact`, `/api/v1/documents/*/analyze` (12 static rules + 1-call AI adapter).

### 5.3. Kiến trúc Phân tầng MVC Nghiêm ngặt (`lexide-backend`)

Tuân thủ `project/ai-rules/06-backend-architecture.md` (được kiểm tra tự động bởi `tests/mvc-layers.test.ts`):

- **Luồng phụ thuộc:** `routes/ → middlewares/ + validators/ → controllers/ → models/ + lib/ → views/`.
- **Quy tắc bắt buộc:**
  - Chỉ `src/models/*.ts` được phép gọi `.prepare(` / `.batch(` (D1 SQL).
  - `src/models/` và `src/lib/` không được import `hono` hoặc `../views/*`.
  - `src/views/` chỉ serialize DTO và RFC 9457 `ProblemDetails`, không chứa SQL.

| Tầng MVC | Đã triển khai trên `main` | Mở rộng theo SRS |
|---|---|---|
| `routes/` | `system.routes.ts`, `auth.routes.ts`, `workspace.routes.ts`, `document.routes.ts` | `relation.routes.ts`, `analysis.routes.ts` |
| `controllers/` | `system.controller.ts`, `auth.controller.ts`, `workspace.controller.ts`, `document.controller.ts` | `relation.controller.ts`, `analysis.controller.ts` |
| `models/` | `system.model.ts`, `user.model.ts`, `refresh-token.model.ts`, `workspace.model.ts`, `document.model.ts`, `idempotency.model.ts` | `provision.model.ts`, `relation.model.ts`, `analysis.model.ts` |
| `validators/` | `auth.validator.ts`, `workspace.validator.ts`, `document.validator.ts` | `relation.validator.ts`, `analysis.validator.ts` |
| `views/` | `common.view.ts`, `problem.view.ts`, `system.view.ts`, `auth.view.ts`, `workspace.view.ts`, `document.view.ts` | `relation.view.ts`, `analysis.view.ts` |
| `lib/` | `crypto.ts`, `docx.ts`, `hash.ts`, `logger.ts`, `outline.ts` | `static-linter.ts`, `impact-bfs.ts`, `ai-adapter.ts` |

### 5.4. Kiến trúc Tích hợp AI Gọn & An toàn

#### Luồng 1: AI Hỗ trợ Nối Lược đồ (`POST /api/v1/documents/{id}/relations/suggest`)

```mermaid
sequenceDiagram
    participant U as Editor UI
    participant C as RelationController
    participant M as D1 Models
    participant AI as External LLM Adapter
    U->>C: POST /relations/suggest
    C->>M: Doc + Provisions + Workspace Docs
    C->>AI: 1-call JSON prompt (timeout 12s)
    alt AI thanh cong
        AI-->>C: Candidate edges + evidence
        C->>C: Validate IDs ton tai trong Workspace
        C->>M: Luu canh trang thai SUGGESTED
        C-->>U: 200 OK (suggestions[])
    else AI loi / timeout
        AI-->>C: Error / Timeout
        C-->>U: 503 Service Unavailable (RFC 9457)
    end
```

#### Luồng 2: Phát hiện Lỗ hổng Lai (`POST /api/v1/documents/{id}/analyze`)

```mermaid
sequenceDiagram
    participant U as Editor UI
    participant C as AnalysisController
    participant L as Static Linter (12 rules)
    participant AI as External LLM Adapter
    participant M as D1 Models
    U->>C: POST /analyze (include_ai=true)
    C->>M: Kiem tra cache (doc_id, content_hash)
    C->>L: Chay 12 quy tac tinh (<100ms)
    L-->>C: static_findings[]
    C->>AI: 1-call Semantic Flaw Prompt (timeout 12s)
    alt AI thanh cong
        AI-->>C: ai_findings[] + quote
        C->>C: Grounding Gate (verify quote trong raw text)
        C->>M: Luu AnalysisRun (ai_status=COMPLETED)
        C-->>U: 200 OK (static + verified AI findings)
    else AI loi / timeout / 429
        AI-->>C: Error / Timeout
        C->>M: Luu AnalysisRun (ai_status=DEGRADED)
        C-->>U: 200 OK (static_findings + ai_status=DEGRADED)
    end
```

---

## 6. Yêu cầu Chức năng (Functional Requirements)

> Quy ước trạng thái: `[ĐÃ TRIỂN KHAI]` = đã có trên nhánh `main`; `[ĐÃ TRIỂN KHAI LÕI + MỞ RỘNG]` = đã có lõi trên `main`, bổ sung thêm tính năng; `[MỞ RỘNG]` = thiết kế mới cho giai đoạn hoàn thiện.

### FR-01 — System Health, Readiness & JWKS `[ĐÃ TRIỂN KHAI]`
- `GET /healthz`: trả `200 OK` (`{ status: "ok", service: "lexide-backend", version }`) không chạm DB.
- `GET /ready`: kiểm tra kết nối D1 (`SELECT 1`) và cặp khóa RSA trong KV; lỗi trả `503 Service Unavailable` (RFC 9457).
- `GET /.well-known/jwks.json`: công bố public key RS256 đang hoạt động.

### FR-02 — Authentication RS256 JWT & Refresh Token Rotation `[ĐÃ TRIỂN KHAI]`
- `POST /api/v1/auth/register`: tạo tài khoản với PBKDF2 salted hash, hỗ trợ `Idempotency-Key` (`409` nếu tái sử dụng key khác payload, `409` nếu trùng email).
- `POST /api/v1/auth/login`: cấp `access_token` (RS256 JWT, TTL 3600s) và `refresh_token` (opaque, TTL 7 ngày).
- `POST /api/v1/auth/refresh`: xoay vòng `refresh_token`; nếu phát hiện token đã thu hồi (`revoked = 1`) được dùng lại, thu hồi toàn bộ `family_id` và trả `401`.
- `POST /api/v1/auth/logout` (`204`) và `GET /api/v1/auth/me` (`200`).

### FR-03 — Multi-Workspace & RBAC `[ĐÃ TRIỂN KHAI LÕI + MỞ RỘNG]`
- `GET/POST /api/v1/workspaces`, `GET/DELETE /api/v1/workspaces/{workspaceId}` (soft delete chỉ `OWNER`), `POST /api/v1/workspaces/{workspaceId}/members` (`OWNER | EDITOR | VIEWER`).
- **Mở rộng:** Bổ sung middleware kiểm tra `workspaceRole !== "VIEWER"` trên toàn bộ endpoint ghi (`POST`, `PUT`, `PATCH`, `DELETE`) thuộc `/api/v1/documents*`, `/relations*`, `/analyze`, trả `403 Forbidden` nếu `VIEWER` cố ghi dữ liệu.

### FR-04 — Kho văn bản & Import `.txt`/`.docx` `[ĐÃ TRIỂN KHAI]`
- `GET /api/v1/documents` hỗ trợ lọc `kind` (`CORPUS | DRAFT`), tìm kiếm `q` theo `title`/`doc_number` và phân trang cursor (`limit`, `cursor`).
- `POST /api/v1/documents` (hỗ trợ `Idempotency-Key`) và `POST /api/v1/documents/import` (multipart `.txt`/`.docx`, giới hạn giải nén XML `word/document.xml` ≤ 10 MB).
- `GET /api/v1/documents/{id}`, `DELETE /api/v1/documents/{id}` (soft delete trả `{ deleted: true, id }`).

### FR-05 — Quản lý Phiên bản & Metadata Hiệu lực `[ĐÃ TRIỂN KHAI LÕI + MỞ RỘNG]`
- `PUT /api/v1/documents/{id}` tự động tăng `version`, tính `content_hash`, tách lại `outline` và ghi `document_versions`.
- `GET /api/v1/documents/{id}/versions` trả lịch sử phiên bản.
- **Mở rộng:** Thêm `issued_date`, `effective_date`, `lifecycle_status` (`DRAFT | ACTIVE | AMENDED | REPLACED | REPEALED`) vào `documents` và thêm `GET /api/v1/documents/{id}/versions/{version}` để xem lại nội dung chi tiết của phiên bản cũ.

### FR-06 — Tách Cấu trúc & Lập chỉ mục Điều khoản (`Provisions`) `[ĐÃ TRIỂN KHAI LÕI + MỞ RỘNG]`
- `parseVietnameseOutline()` tách cây `Chương → Điều → Khoản → Điểm` và phục vụ `GET /api/v1/documents/{id}/outline`.
- **Mở rộng:** Hỗ trợ thêm cấp `SECTION` (`Mục`), đồng bộ hóa (materialize) toàn bộ node vào bảng `provisions` với `provision_key` ổn định (`dieu-6/khoan-2/diem-a`), cung cấp `GET /api/v1/documents/{id}/provisions` để phục vụ nối lược đồ tới cấp điều khoản.

### FR-07 — Hỗ trợ Soạn thảo trên VS Code IDE `[ĐÃ TRIỂN KHAI LÕI + MỞ RỘNG]`
- Đã có: CodeMirror 6 với số dòng, tab editor, Outline tree bấm nhảy dòng, `Ctrl+S` lưu tăng version.
- **Mở rộng:** Nút chèn nhanh khung `Chương / Điều / Khoản / Điểm` theo số thứ tự kế tiếp, gạch chân/highlight dòng có lỗi từ kết quả phân tích và nhảy thẳng tới dòng lỗi khi bấm vào item trong tab `PROBLEMS`.

### FR-08 — Quản lý Quan hệ Cấp Văn bản `[MỞ RỘNG]`
- `GET /api/v1/documents/{id}/relations`, `POST /api/v1/document-relations`, `PATCH /api/v1/document-relations/{id}` (duyệt `ACCEPTED | REJECTED`), `DELETE /api/v1/document-relations/{id}`.
- Chặn tự nối (`source_document_id === target_document_id` → `422`) và kiểm tra cả hai văn bản thuộc cùng Workspace (`404`).

### FR-09 — Quản lý Quan hệ Cấp Điều khoản `[MỞ RỘNG]`
- `GET /api/v1/provisions/{provisionId}/relations`, `POST /api/v1/provision-relations`, `PATCH /api/v1/provision-relations/{id}`, `DELETE /api/v1/provision-relations/{id}`.
- Cho phép nối từ một Điều/Khoản/Điểm cụ thể của văn bản nguồn tới Điều/Khoản/Điểm của văn bản đích trong cùng Workspace.
- Khi `PUT` văn bản làm mất `provision_key` đích, đánh dấu `broken_target = 1` trên cạnh liên quan.

### FR-10 — AI Hỗ trợ Nối Lược đồ (Human-in-the-loop) `[MỞ RỘNG]`
- `POST /api/v1/documents/{id}/relations/suggest`: gửi nội dung văn bản + danh sách tóm tắt văn bản và `provisions` trong Workspace tới External LLM Adapter (1-call JSON).
- Mọi cạnh AI đề xuất được lưu với `source = "AI_SUGGESTED"`, `status = "SUGGESTED"`. Hệ thống **tự động loại bỏ** bất kỳ đề xuất nào tham chiếu tới ID không tồn tại trong Workspace.
- Người dùng phải bấm duyệt (`ACCEPTED`) hoặc từ chối (`REJECTED`) trước khi cạnh có hiệu lực trong tính toán tác động.

### FR-11 — Lược đồ Tổng hợp & Phân tích Phạm vi Tác động BFS `[MỞ RỘNG]`
- `GET /api/v1/graph`: trả về tập `nodes` (văn bản) và `edges` (quan hệ cấp văn bản + tổng hợp số cạnh cấp điều khoản) trong Workspace, hỗ trợ lọc theo `status`.
- `GET /api/v1/documents/{id}/impact?max_depth=1..5`: chạy 100% tất định (chỉ tính trên cạnh `ACCEPTED`):
  - Tầng 1: văn bản bị tác động trực tiếp (`AMENDS | SUPPLEMENTS | REPLACES | REPEALS`).
  - Tầng 2..`max_depth`: duyệt BFS ngược trên đồ thị phụ thuộc (`GUIDES | LEGAL_BASIS | REFERENCES | AMENDS | SUPPLEMENTS`), trả `impact_path`.
  - Trả kèm `affected_provisions` và `unresolved_citations` (số hiệu văn bản được nhắc nhưng chưa có trong Workspace).

### FR-12 — Kiểm định Tĩnh Tất định (12 Quy tắc, 4 Nhóm) `[MỞ RỘNG]`
Chạy 100% tất định trong Worker (< 100 ms, 0 token):
1. **Kết cấu (`STRUCTURE`):** `STRUCT_DUPLICATE_NUMBER` (trùng số hiệu cùng cấp), `STRUCT_NUMBERING_GAP` (nhảy cóc số Điều/Khoản/Điểm), `STRUCT_INVALID_HIERARCHY` (sai thứ bậc cha-con), `STRUCT_EMPTY_PROVISION` (điều khoản rỗng).
2. **Dẫn chiếu & Đồ thị (`REFERENCE_GRAPH`):** `REF_BROKEN_INTERNAL` (viện dẫn Điều/Khoản không tồn tại hoặc `broken_target = 1`), `REF_SELF_LOOP` (văn bản/điều khoản tự trỏ chính nó), `GRAPH_RELATION_CYCLE` (chu trình sửa đổi/thay thế), `GRAPH_AMEND_REPEALED` (sửa đổi văn bản đã có trạng thái `REPLACED`/`REPEALED`).
3. **Định lượng (`QUANTITATIVE`):** `QUANT_INVERTED_RANGE` (mức tối thiểu > tối đa, VD: "từ 5.000.000 đến 3.000.000 đồng"), `QUANT_INVALID_POINTS` (điểm trừ GPLX ngoài khoảng 1–12).
4. **Kỹ thuật soạn thảo (`DRAFTING_BASIC`):** `TEMP_EFFECTIVE_BEFORE_ISSUED` (`effective_date < issued_date`), `LANG_VAGUE_OR_OPEN_EXCEPTION` (cụm từ mở không căn cứ như "trừ trường hợp đặc biệt", "và các trường hợp khác").

### FR-13 — AI Phát hiện Lỗ hổng Ngữ nghĩa & Graceful Degradation `[MỞ RỘNG]`
- `POST /api/v1/documents/{id}/analyze` (body: `{ include_ai?: boolean }`, mặc định `true`) và `GET /api/v1/documents/{id}/analyses` (lịch sử các lần kiểm định).
- Lớp 2 gọi External LLM Adapter (1-call JSON, timeout 12s) tìm 3 nhóm lỗi: `AI_LOOPHOLE`, `AI_AMBIGUITY`, `AI_CONFLICT` (đối chiếu với văn bản liên kết trong Workspace).
- **Anti-Hallucination Grounding Gate:** Mọi finding từ AI bắt buộc có `quote` khớp nguyên văn (sau chuẩn hóa khoảng trắng) trong nội dung văn bản nguồn; nếu không khớp sẽ bị loại bỏ trước khi lưu.
- **Graceful Degradation:** Nếu AI timeout, lỗi mạng, `429`, JSON hỏng hoặc chưa cấu hình `AI_API_KEY`, hệ thống **vẫn trả `200 OK`** với đầy đủ kết quả Lớp 1 tất định và `ai_status: "DEGRADED"`.

---

## 7. Mô hình Dữ liệu & Tiến hóa Schema D1

### 7.1. Sơ đồ ERD tổng thể (12 bảng trên Cloudflare D1)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "has"
    users ||--o{ workspaces : "owns"
    users ||--o{ workspace_members : "joins"
    workspaces ||--o{ workspace_members : "has"
    workspaces ||--o{ documents : "contains"
    documents ||--o{ document_versions : "versions"
    documents ||--o{ provisions : "indexes"
    provisions ||--o{ provisions : "parent_of"
    documents ||--o{ document_relations : "source_doc"
    documents ||--o{ document_relations : "target_doc"
    provisions ||--o{ provision_relations : "source_prov"
    provisions ||--o{ provision_relations : "target_prov"
    documents ||--o{ analysis_runs : "analyzed_by"
    analysis_runs ||--o{ analysis_findings : "produces"
```

### 7.2. Bảng đã triển khai (`0001_init.sql` & `0002_unify_backend.sql`)
- `users` (`id`, `email`, `password_hash`, `password_salt`, `full_name`, `role`, `created_at`)
- `refresh_tokens` (`token_hash`, `family_id`, `user_id`, `revoked`, `replaced_by_hash`, `expires_at`, `created_at`)
- `workspaces` (`id`, `owner_user_id`, `name`, `description`, `status`, `created_at`)
- `workspace_members` (`workspace_id`, `user_id`, `member_role`, `created_at`)
- `documents` (`id`, `workspace_id`, `title`, `kind`, `doc_number`, `doc_type`, `issuing_body`, `version`, `content`, `content_hash`, `article_count`, `clause_count`, `point_count`, `outline_json`, `deleted_at`, `created_at`, `updated_at`)
- `document_versions` (`document_id`, `version`, `content`, `content_hash`, `article_count`, `clause_count`, `point_count`, `outline_json`, `change_note`, `created_at`)
- `idempotency_keys` (`scope`, `idem_key`, `payload_hash`, `status_code`, `response_body`, `created_at`)

### 7.3. Đặc tả Migration mở rộng (`0003_provisions_relations_analysis.sql`)

```sql
-- 1. Mở rộng metadata hiệu lực cho documents (tương thích ngược)
ALTER TABLE documents ADD COLUMN issued_date TEXT;
ALTER TABLE documents ADD COLUMN effective_date TEXT;
ALTER TABLE documents ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'DRAFT';

-- 2. Chỉ mục điều khoản ổn định theo provision_key
CREATE TABLE IF NOT EXISTS provisions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    parent_id TEXT,
    provision_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('CHAPTER','SECTION','ARTICLE','CLAUSE','POINT')),
    number TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    raw_text TEXT NOT NULL DEFAULT '',
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (document_id, provision_key),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_provisions_doc ON provisions(document_id, start_line);

-- 3. Quan hệ cấp văn bản
CREATE TABLE IF NOT EXISTS document_relations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    source_document_id TEXT NOT NULL,
    target_document_id TEXT NOT NULL,
    relation_type TEXT NOT NULL CHECK (relation_type IN ('AMENDS','SUPPLEMENTS','REPLACES','REPEALS','REFERENCES','GUIDES','LEGAL_BASIS')),
    source TEXT NOT NULL CHECK (source IN ('MANUAL','AI_SUGGESTED')),
    status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED','SUGGESTED','REJECTED')),
    evidence_text TEXT,
    confidence REAL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workspace_id, source_document_id, target_document_id, relation_type)
);

-- 4. Quan hệ cấp điều khoản
CREATE TABLE IF NOT EXISTS provision_relations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    source_provision_id TEXT NOT NULL,
    target_provision_id TEXT NOT NULL,
    relation_type TEXT NOT NULL CHECK (relation_type IN ('AMENDS','SUPPLEMENTS','REPLACES','REPEALS','REFERENCES')),
    source TEXT NOT NULL CHECK (source IN ('MANUAL','AI_SUGGESTED')),
    status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (status IN ('ACCEPTED','SUGGESTED','REJECTED')),
    evidence_text TEXT,
    confidence REAL,
    broken_target INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workspace_id, source_provision_id, target_provision_id, relation_type)
);

-- 5. Lịch sử phân tích lỗ hổng & danh sách phát hiện
CREATE TABLE IF NOT EXISTS analysis_runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    ai_status TEXT NOT NULL CHECK (ai_status IN ('COMPLETED','DEGRADED','SKIPPED')),
    static_count INTEGER NOT NULL DEFAULT 0,
    ai_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analysis_runs_doc ON analysis_runs(document_id, created_at);

CREATE TABLE IF NOT EXISTS analysis_findings (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('STATIC_RULE','AI_SEMANTIC')),
    category TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('ERROR','WARNING','INFO')),
    rule_code TEXT NOT NULL,
    provision_id TEXT,
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    quote TEXT,
    message TEXT NOT NULL,
    suggestion TEXT,
    FOREIGN KEY (run_id) REFERENCES analysis_runs(id) ON DELETE CASCADE
);
```

---

## 8. Đặc tả Hợp đồng API RESTful Chuẩn SOA (OpenAPI 3.1)

### 8.1. Quy ước chung
- **Base prefix:** `/api/v1` (trừ `/healthz`, `/ready`, `/.well-known/jwks.json`).
- **Headers chuẩn:** `Authorization: Bearer <jwt>`, `X-Workspace-Id: <uuid>` (bắt buộc cho tài nguyên Workspace), `X-Correlation-Id: <uuid>` (trả về ở mọi response), `Idempotency-Key` (cho `POST /auth/register`, `POST /documents`, `POST /analyze`).
- **Phân trang:** `{ "items": [...], "pagination": { "limit": 20, "next_cursor": "...", "has_more": true } }`.
- **Lỗi chuẩn RFC 9457 (`application/problem+json`):** gồm `type` (`https://lexide.local/problems/<slug>`), `title`, `status`, `detail`, `instance`, `correlation_id`, và `errors[]` khi lỗi validation.
  - Status codes: `200`, `201` (+ `Location`), `204`, `400` (Zod validation / query sai), `401` (thiếu/sai JWT), `403` (sai Workspace hoặc `VIEWER` ghi), `404`, `409` (`Idempotency-Key` lệch payload hoặc trùng khóa), `422` (vi phạm logic nghiệp vụ mở rộng như tự nối cạnh), `429` (+ `Retry-After`), `500`, `503`.

### 8.2. Danh mục 37 Endpoints (21 đã triển khai + 16 mở rộng)

#### A. Đã triển khai trên nhánh `main` (21 endpoints)
| Method | Path | Auth / RBAC | Ghi chú |
|---|---|---|---|
| `GET` | `/healthz`, `/ready`, `/.well-known/jwks.json` | Public | Liveness, Readiness (D1+KV), JWKS |
| `POST` | `/api/v1/auth/register` | Public | `Idempotency-Key`, trả `201` |
| `POST` | `/api/v1/auth/login`, `/refresh`, `/logout` | Public | RS256 JWT + Refresh Rotation (`204` logout) |
| `GET` | `/api/v1/auth/me` | Bearer | Hồ sơ người dùng hiện tại |
| `GET`, `POST` | `/api/v1/workspaces` | Bearer | Danh sách & tạo Workspace |
| `GET`, `DELETE` | `/api/v1/workspaces/{workspaceId}` | Member / `OWNER` | `DELETE` trả `204` |
| `POST` | `/api/v1/workspaces/{workspaceId}/members` | `OWNER` | Gán `OWNER \| EDITOR \| VIEWER` |
| `GET`, `POST` | `/api/v1/documents` | Member / `OWNER\|EDITOR` | `POST` hỗ trợ `Idempotency-Key` (`201`) |
| `POST` | `/api/v1/documents/import` | `OWNER\|EDITOR` | Multipart `.txt`/`.docx` (`201`) |
| `GET`, `PUT`, `DELETE` | `/api/v1/documents/{documentId}` | Member / `OWNER\|EDITOR` | `PUT` tăng version; `DELETE` trả `200 {deleted, id}` |
| `GET` | `/api/v1/documents/{documentId}/versions` | Member | Lịch sử phiên bản |
| `GET` | `/api/v1/documents/{documentId}/outline` | Member | Cây `OutlineNode[]` theo `?version=` |

#### B. Mở rộng theo SRS (16 endpoints)
| Method | Path | Auth / RBAC | Ghi chú |
|---|---|---|---|
| `GET` | `/api/v1/documents/{documentId}/versions/{version}` | Member | Xem nội dung chi tiết phiên bản cũ |
| `GET` | `/api/v1/documents/{documentId}/provisions` | Member | Danh sách `provisions` có `provision_key` |
| `GET` | `/api/v1/documents/{documentId}/relations` | Member | Quan hệ cấp văn bản (incoming/outgoing) |
| `POST` | `/api/v1/document-relations` | `OWNER\|EDITOR` | Tạo cạnh cấp văn bản (`MANUAL`) |
| `PATCH`, `DELETE` | `/api/v1/document-relations/{relationId}` | `OWNER\|EDITOR` | Duyệt `ACCEPTED\|REJECTED` hoặc xóa |
| `GET` | `/api/v1/provisions/{provisionId}/relations` | Member | Quan hệ cấp điều khoản |
| `POST` | `/api/v1/provision-relations` | `OWNER\|EDITOR` | Tạo cạnh cấp điều khoản (`MANUAL`) |
| `PATCH`, `DELETE` | `/api/v1/provision-relations/{relationId}` | `OWNER\|EDITOR` | Duyệt `ACCEPTED\|REJECTED` hoặc xóa |
| `POST` | `/api/v1/documents/{documentId}/relations/suggest` | `OWNER\|EDITOR` | **AI hỗ trợ nối lược đồ** (`SUGGESTED`) |
| `GET` | `/api/v1/graph` | Member | Đồ thị tổng hợp toàn Workspace |
| `GET` | `/api/v1/documents/{documentId}/impact` | Member | Phân tích tác động BFS (`?max_depth=1..5`) |
| `POST` | `/api/v1/documents/{documentId}/analyze` | `OWNER\|EDITOR` | **Phát hiện lỗ hổng lai** (`STATIC` + `AI`) |
| `GET` | `/api/v1/documents/{documentId}/analyses` | Member | Lịch sử các lần chạy phân tích |

### 8.3. Ví dụ Payload cho 2 Luồng AI Cốt lõi

**1. `POST /api/v1/documents/{documentId}/relations/suggest`** (Response `200 OK`):
```json
{
  "document_id": "0196...",
  "document_relations": [
    {
      "id": "0196...",
      "target_document_id": "0196...",
      "relation_type": "AMENDS",
      "source": "AI_SUGGESTED",
      "status": "SUGGESTED",
      "evidence_text": "Sửa đổi, bổ sung khoản 2 Điều 6 Nghị định 168/2024/NĐ-CP",
      "confidence": 0.92
    }
  ],
  "provision_relations": [
    {
      "id": "0196...",
      "source_provision_id": "0196...",
      "target_provision_id": "0196...",
      "relation_type": "AMENDS",
      "source": "AI_SUGGESTED",
      "status": "SUGGESTED",
      "evidence_text": "Sửa đổi điểm a khoản 2 Điều 6...",
      "confidence": 0.89
    }
  ]
}
```

**2. `POST /api/v1/documents/{documentId}/analyze`** (Response `200 OK` — kịch bản `DEGRADED`):
```json
{
  "run_id": "0196...",
  "document_id": "0196...",
  "ai_status": "DEGRADED",
  "ai_degraded_reason": "External AI provider timeout after 12000ms",
  "static_count": 1,
  "ai_count": 0,
  "findings": [
    {
      "id": "0196...",
      "source": "STATIC_RULE",
      "category": "QUANTITATIVE",
      "severity": "ERROR",
      "rule_code": "QUANT_INVERTED_RANGE",
      "start_line": 12,
      "end_line": 12,
      "quote": "Phạt tiền từ 5.000.000 đồng đến 3.000.000 đồng",
      "message": "Mức phạt tối thiểu (5.000.000) lớn hơn mức tối đa (3.000.000).",
      "suggestion": "Điều chỉnh lại cận dưới nhỏ hơn hoặc bằng cận trên."
    }
  ]
}
```

### 8.4. Chiến lược Versioning & Deprecation Lifecycle
- Giữ ổn định `/api/v1` cho mọi thay đổi tương thích ngược (thêm endpoint mới, thêm field optional).
- Khi có thay đổi phá vỡ (breaking change), phát hành `/api/v2` và áp dụng vòng đời 4 pha (**Plan → Pilot → Migrate → Sunset**): gắn `deprecated: true` trong OpenAPI, trả header `Deprecation` (RFC 9745), `Sunset` (RFC 8594) và `Link: <migration-guide>; rel="deprecation"`; sau ngày Sunset trả `410 Gone` (RFC 9457).

---

## 9. Yêu cầu Giao diện Người dùng (LexIDE VS Code Style)

### 9.1. Thành phần đã triển khai (`project/frontend/`)
- Giao diện VS Code Dark Modern gồm: `TitleBar` (Workspace switcher), `ActivityBar` (`EXPLORER`, `SEARCH`, `ACCOUNT`), `ExplorerPane` (`DRAFT`/`CORPUS`, import `.txt`/`.docx`, `OutlineTree` bấm nhảy dòng), `TabBar`, `LegalEditor` (CodeMirror 6 + Breadcrumb + `Ctrl+S`), `BottomPanel` (`OUTPUT`, `PROBLEMS`, `VERSIONS` + RFC 9457 drawer + nút test `401`/`404`/`409`) và `StatusBar`.

### 9.2. Mở rộng giao diện theo SRS
1. **Hỗ trợ soạn thảo trên `LegalEditor`:** Thanh công cụ chèn nhanh mẫu `Chương / Điều / Khoản / Điểm` đúng thứ tự kế tiếp; gạch chân/đánh dấu dòng lỗi từ `analysis_findings`.
2. **Nâng cấp tab `PROBLEMS`:** Hiển thị danh sách lỗ hổng từ `/analyze` (phân biệt badge `STATIC` vs `AI`, hiển thị banner vàng khi `ai_status = "DEGRADED"`), bấm vào dòng lỗi để nhảy thẳng tới `start_line` trong CodeMirror 6.
3. **Chế độ `RELATIONS / GRAPH` trên Activity Bar:** Hiển thị danh sách quan hệ cấp văn bản & cấp điều khoản, nút **"Gợi ý nối bằng AI"**, nút duyệt `Chấp nhận / Từ chối` cho cạnh `SUGGESTED`, và bảng **Phạm vi tác động (Direct + BFS)** kèm `unresolved_citations`.

---

## 10. Yêu cầu Phi chức năng (Non-Functional Requirements)

- **NFR-01 — Bảo mật (OWASP API Security Top 10):**
  - Xác thực RS256 JWT stateless qua JWKS; mật khẩu PBKDF2 salted; `refresh_token` lưu SHA-256 hash có reuse detection.
  - Cô lập đa Workspace ở mọi truy vấn D1 (`workspace_id`); chặn `VIEWER` ghi dữ liệu (`403`).
  - Rate limit 300 req/60s/IP qua Cloudflare `RATE_LIMITER`; không commit secret lên Git.
- **NFR-02 — Hiệu năng & SLO:**
  - Kiểm định tĩnh 12 quy tắc (`STATIC_RULE`): `< 100 ms` cho văn bản ≤ 500 Điều.
  - Phân tích tác động BFS (`max_depth ≤ 5`): `< 150 ms` trong phạm vi Workspace.
  - Gọi External AI Adapter có timeout cứng `12.000 ms`.
- **NFR-03 — Độ tin cậy & An toàn AI:**
  - **Graceful Degradation:** Lỗi AI không bao giờ làm hỏng `/analyze`; luôn trả kết quả tĩnh + `ai_status: "DEGRADED"`.
  - **Anti-Hallucination:** Cạnh AI gợi ý phải có ID hợp lệ trong Workspace và ở trạng thái `SUGGESTED`; finding AI phải có `quote` khớp nguyên văn bản nguồn.
- **NFR-04 — Khả năng Quan sát:**
  - Mọi request/response có `X-Correlation-Id`; log JSON một dòng gồm `ts, level, service, correlation_id, method, path, status, duration_ms`.
- **NFR-05 — Bảo trì & Kỷ luật Kiến trúc:**
  - Tuân thủ tuyệt đối ranh giới MVC (`tests/mvc-layers.test.ts`), Contract-First (`openapi.yaml`), và migration chỉ thêm mới (`0003_*.sql`).

---

## 11. Chiến lược Kiểm thử, CI/CD & Tiêu chí Nghiệm thu

### 11.1. Chiến lược kiểm thử 5 tầng
1. **Static & Contract Lint:** `tsc --noEmit`, `svelte-check`, `@redocly/cli lint openapi.yaml` (0 errors, 0 warnings).
2. **MVC & Unit Tests (`bun test`):** `tests/mvc-layers.test.ts`, unit test cho `outline.ts`, `static-linter.ts`, `impact-bfs.ts`, `ai-adapter.ts` (mock timeout/429).
3. **AJV Contract Tests (`tests/contract.test.ts`):** đối chiếu response thật với schema trong `openapi.yaml`.
4. **E2E & Postman/Newman:** `./scripts/e2e.sh` trên Wrangler local và bộ Postman Collection (`44+` requests) chạy qua Newman.
5. **CI/CD (`.github/workflows/ci.yml`, `cd.yml`):** tự động lint, test, migrate D1 remote, deploy 2 Workers và chạy `smoke-live.sh`.

### 11.2. Tiêu chí Nghiệm thu (Acceptance Criteria)
- **AC-01..AC-06 (Đã đạt trên `main`):** Health/Ready/JWKS; Auth RS256 + Refresh Rotation + `Idempotency-Key`; Multi-Workspace isolation; CRUD/Import `.txt`/`.docx` + Outline + Versioning; RFC 9457 + `X-Correlation-Id`; CI/CD 2 Workers + Postman/Newman.
- **AC-07:** `VIEWER` gọi bất kỳ endpoint ghi nào đều nhận `403 Forbidden`.
- **AC-08:** Cập nhật văn bản giữ nguyên `id` của các `provisions` có `provision_key` không đổi.
- **AC-09:** Tạo/duyệt/xóa được quan hệ cấp văn bản và cấp điều khoản; tự nối trả `422`.
- **AC-10:** `POST .../relations/suggest` chỉ trả cạnh `SUGGESTED` có ID hợp lệ trong Workspace.
- **AC-11:** `GET .../impact?max_depth=3` trả đúng tác động trực tiếp tầng 1, chuỗi BFS tầng 2–3 và `unresolved_citations`.
- **AC-12:** `POST .../analyze` phát hiện chính xác 12 quy tắc tĩnh trong `< 100 ms`.
- **AC-13:** Khi AI trả lỗi/timeout, `POST .../analyze` vẫn trả `200 OK` với kết quả tĩnh và `ai_status: "DEGRADED"`.
- **AC-14:** Finding AI có `quote` không tồn tại trong văn bản bị Grounding Gate loại bỏ.
- **AC-15:** `tests/mvc-layers.test.ts`, `contract.test.ts`, `redocly lint` và `wrangler deploy --dry-run` đều PASS.
- **AC-16:** Demo hoàn chỉnh trên giao diện LexIDE VS Code kết nối API thật.

---

## 12. Kịch bản Demo End-to-End cho Bảo vệ Môn SOA

### Kịch bản 1 — Soạn thảo, Nối Lược đồ Điều khoản & Phân tích Tác động (Happy Path)
1. Đăng nhập trên LexIDE (`AccountPane`) → hệ thống cấp RS256 JWT, tải Workspace.
2. Tạo/chọn văn bản nền (`CORPUS`: NĐ 168/2024, TT 73/2024) và mở dự thảo (`DRAFT`: Dự thảo sửa đổi 2026) trên CodeMirror 6.
3. Sửa một Điều/Khoản, bấm `Ctrl+S` → phiên bản tăng `v1 → v2`, `OutlineTree` và bảng `provisions` cập nhật tức thì.
4. Mở tab `RELATIONS / GRAPH`, bấm **"Gợi ý nối bằng AI"** → AI đề xuất cạnh `AMENDS` tới `Điều 6 Khoản 2` của NĐ 168/2024 (`SUGGESTED`) → người dùng bấm **Chấp nhận** (`ACCEPTED`).
5. Chạy **Phân tích phạm vi tác động (`max_depth=3`)** → hiển thị tác động trực tiếp tới NĐ 168/2024 và tác động dây chuyền tới TT 73/2024.

### Kịch bản 2 — Phát hiện Lỗ hổng Lai, Graceful Degradation & Negative SOA Probes
1. Nhập đoạn văn bản có lỗi ngược khung phạt (`từ 5.000.000 đến 3.000.000 đồng`) và cụm từ mơ hồ (`trừ trường hợp đặc biệt`), bấm **Phân tích lỗ hổng**.
2. Tab `PROBLEMS` hiển thị ngay lỗi `QUANT_INVERTED_RANGE` (`ERROR`) và `LANG_VAGUE_OR_OPEN_EXCEPTION` (`WARNING`) kèm lỗi ngữ nghĩa từ AI; bấm vào lỗi để nhảy tới đúng dòng.
3. Giả lập tắt/timeout `AI_API_KEY` và chạy lại phân tích → hệ thống không sập, trả `200 OK` với `ai_status: "DEGRADED"` và vẫn giữ nguyên kết quả 12 quy tắc tĩnh.
4. Bấm các nút **Test 401**, **Test 404**, **Test 409** trên `OUTPUT` panel để chứng minh chuẩn lỗi RFC 9457 `application/problem+json` và `X-Correlation-Id`.
