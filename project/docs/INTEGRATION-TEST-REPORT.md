# Báo cáo Kiểm thử Tích hợp Runtime Thật (Zero-Mock Integration Test Report) — LexIDE `v1.0.0`

- **Ngày thực thi:** 20/12/2026 (`2026-12-20T15:04:35Z`)
- **Môi trường Runtime thật:** Windows (`win32`) · Node.js `v22.15.1` · Cloudflare `wrangler 4.172.1` (`workerd`) · Python `3.12.10` · `pytest 9.2.0` · `httpx 0.29.0` · `jsonschema 4.26.0` (Draft 2020-12)
- **Nhánh Git kiểm thử:** `test/integration-real-runtime`
- **Vị trí mã nguồn test:** [`project/tests/integration/`](../tests/integration/README.md) *(độc lập hoàn toàn, giữ nguyên 100% pipeline `.github/workflows/ci.yml`)*
- **Bộ Log & Bằng chứng thực tế đã lưu:**
  - [`project/tests/integration/evidence/pytest-detailed-run.txt`](../tests/integration/evidence/pytest-detailed-run.txt) — Log terminal chi tiết toàn bộ 65 TCs kèm khung `[CHẨN ĐOÁN MODULE & MỨC ĐỘ NGHIÊM TRỌNG]`
  - [`project/tests/integration/evidence/test-results-summary.json`](../tests/integration/evidence/test-results-summary.json) — Kết quả tổng hợp có cấu trúc (thời lượng từng TC, module, file nguồn, severity, triage)
  - [`project/tests/integration/evidence/http-db-trace.jsonl`](../tests/integration/evidence/http-db-trace.jsonl) — Nhật ký từng gói tin HTTP (`X-Correlation-Id`, status, latency) và từng truy vấn SQLite vật lý trên D1
  - [`project/tests/integration/evidence/junit-integration.xml`](../tests/integration/evidence/junit-integration.xml) — Báo cáo chuẩn JUnit XML
  - [`project/tests/integration/evidence/wrangler-backend-runtime.txt`](../tests/integration/evidence/wrangler-backend-runtime.txt) & [`wrangler-frontend-runtime.txt`](../tests/integration/evidence/wrangler-frontend-runtime.txt) — Log tiến trình `workerd` thật của 2 Cloudflare Workers

---

## 1. Kế hoạch Kiểm thử Sơ bộ & Phương pháp Luận

### 1.1 Mục tiêu & Ràng buộc Zero-Mock
1. **Loại bỏ hoàn toàn Mock giữa các thành phần:** Không dùng `app.request()` in-process, không dùng `cf-mocks.ts` (SQLite in-memory / `Map` KV), không `spyOn(globalThis, "fetch")`.
2. **Chạy trực tiếp trên tiến trình Runtime thật:**
   - **Frontend Gateway/UI Worker (`lexide-frontend`):** Chạy qua `wrangler dev` phục vụ SPA tĩnh và cấu hình discovery `/config.json`.
   - **Core SOA Service A (`lexide-backend`):** Chạy qua `wrangler dev` gắn kết trực tiếp với **Cloudflare D1 SQLite vật lý trên đĩa**, **Cloudflare KV thật** (RS256 JWKS) và **Cloudflare Rate Limiter thật** (`300 req/60s/IP`).
   - **Downstream Service B (`RealDownstreamAiServer`):** Máy chủ TCP HTTP đa luồng độc lập đóng vai External LLM Provider nhận lời gọi HTTP `POST /v1/chat/completions` thật từ `lexide-backend`, cho phép tái hiện độ trễ `> 3s`, `> 15s`, slow-body drip, HTTP `503/500/429`, đứt kết nối TCP socket và dữ liệu bẩn.
   - **Kiểm chứng D1 Vật lý (`PhysicalD1Inspector`):** Mở trực tiếp tệp `.sqlite` vật lý của D1 ở chế độ WAL read-only để kiểm tra trạng thái thực tế và tính nguyên tử/rollback trên cả 7 bảng (`users`, `refresh_tokens`, `workspaces`, `workspace_members`, `documents`, `document_versions`, `idempotency_keys`).
3. **Đối chiếu Hợp đồng OpenAPI 3.1.0 chặt chẽ:** Mọi response `2xx` và lỗi RFC 9457 `application/problem+json` (`4xx`/`5xx`) đều được validate bằng JSON Schema Draft 2020-12 trích xuất trực tiếp từ [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml) kết hợp kiểm tra headers (`X-API-Version`, `X-Correlation-Id`, `Location`, `WWW-Authenticate`, `Retry-After`).
4. **Triết lý "Viết Test Để Tìm Lỗi" & Tách bạch Chẩn đoán:** Mỗi test case chỉ kiểm chứng **1 trách nhiệm logic duy nhất** và gắn decorator `@tc_meta(...)` định danh rõ **Module**, **File & Dòng mã nguồn**, **Độ nghiêm trọng** và **Khuyến nghị Sửa gấp hay Gia hạn**.

---

## 2. Tổng quan Kết quả Thực thi Theo Log Thực tế

- **Tổng thời gian chạy:** `140.91 giây` (`2 phút 20.9 giây`)
- **Tổng số bài kiểm thử:** **`65` Test Cases** (chia thành **8 nhóm / 8 tệp module**)
  - **`PASSED`:** **`48 / 65`** (`73.85%`) — Toàn bộ 10/10 luồng Happy Path xuyên service, bảo mật RS256 JWT/JWKS, cô lập Tenant/IDOR/RBAC cốt lõi, Optimistic Locking `PUT` và Rate Limiter `429` đều hoạt động vững chắc.
  - **`FAILED` (Phát hiện lỗi / thiếu sót hệ thống thật):** **`17 / 65`** (`26.15%`) — Không có bất kỳ lỗi giả (false-positive) nào từ công cụ test.

### 2.1 Thống kê theo Nhóm Kiểm thử
| Nhóm | Tệp mã nguồn test | Tổng TC | PASSED | FAILED | Ghi chú trọng tâm |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Nhóm 1: Happy Path & Cross-Service DB** | `test_01_happy_path.py` | 10 | **10** | **0** | Luồng chính Frontend ↔ Backend ↔ Downstream AI & D1 ổn định 100% |
| **Nhóm 2: Contract & Schema Violation** | `test_02_contract_violation.py` | 14 | **12** | **2** | Phát hiện thiếu `.strict()` query (`TC-CV-10`) & lọt `text/plain` trên `/ai-review` (`TC-CV-11`) |
| **Nhóm 3: Idempotency & Replay** | `test_03_idempotency.py` | 9 | **5** | **4** | Phát hiện bỏ sót `password` khi băm register (`TC-IDEM-04`), mất `Location` replay, thiếu biên header 128 & thiếu idempotency `/workspaces` |
| **Nhóm 4: Downstream Failure & Timeout** | `test_04_downstream_resilience.py` | 9 | **7** | **2** | Phát hiện hardcode timeout 15s vi phạm SLA 3s (`TC-DS-02`) & báo sai lỗi khi slow-body timeout (`TC-DS-04`) |
| **Nhóm 5: Concurrency & State Machine** | `test_05_concurrency_state.py` | 6 | **3** | **3** | Phát hiện Race Condition nhân đôi Refresh Token (`TC-CONC-05`), `PUT` đè văn bản đã xóa mềm (`TC-CONC-03`) & No-op `PUT` sinh version rác (`TC-CONC-02`) |
| **Nhóm 6: Multi-Tenant Isolation & RBAC** | `test_06_rbac_isolation.py` | 8 | **6** | **2** | Phát hiện tự hạ quyền `OWNER` duy nhất gây mồ côi Workspace (`TC-SEC-01`) & SQL `LIKE` wildcard injection (`TC-SEC-07`) |
| **Nhóm 7: Boundary, Upload & Headers** | `test_07_boundary_security.py` | 5 | **1** | **4** | Phát hiện bơm JSON 5.5 MB không giới hạn vào D1 (`TC-BND-01`), Zip Bomb trả 400 thay vì 413 (`TC-BND-02`), lỗi parser Unicode NFD (`TC-BND-04`) & thiếu `no-store`/`nosniff` (`TC-BND-05`) |
| **Nhóm 8: Auth Lifecycle & Rate Limit** | `test_08_auth_ratelimit.py` | 4 | **4** | **0** | Chặn 100% JWT giả, thu hồi family khi reuse token, chống spoof `X-Forwarded-For` (`429`) |
| **TỔNG CỘNG** | **8 tệp tách bạch** | **65** | **48** | **17** | **Tỉ lệ đạt chuẩn hiện tại: 73.85%** |

### 2.2 Ma trận Phân loại 17 Lỗi theo Độ Nghiêm trọng & Mức Ưu tiên Xử lý
| Độ nghiêm trọng | Số lỗi | Cần SỬA GẤP (`Hotfix / v1.0.1`) | GIA HẠN ĐƯỢC (`Kế hoạch v1.1`) | Danh sách mã Test Case phát hiện lỗi |
| :--- | :---: | :---: | :---: | :--- |
| **`CRITICAL`** | **0** | 0 | 0 | *(Không có lỗi sập hệ thống, rò rỉ khóa RSA hay xuyên thủng cô lập Tenant)* |
| **`HIGH`** | **4** | **4** | 0 | `TC-CONC-05`, `TC-SEC-01`, `TC-IDEM-04`, `TC-DS-02` |
| **`MEDIUM`** | **11** | **2** | **9** | **Sửa gấp:** `TC-CONC-03`, `TC-BND-01` · **Gia hạn v1.1:** `TC-CV-11`, `TC-IDEM-02`, `TC-IDEM-06`, `TC-IDEM-08`, `TC-DS-04`, `TC-CONC-02`, `TC-SEC-07`, `TC-BND-02`, `TC-BND-04` |
| **`LOW`** | **2** | 0 | **2** | `TC-CV-10`, `TC-BND-05` |
| **Tổng cộng** | **17** | **6 lỗi cần sửa gấp** | **11 lỗi gia hạn v1.1** | |

---

## 3. Danh mục Chi tiết 65 Test Cases & Kết quả Thực thi Từng Nhóm

### 3.1 Nhóm 1 — Happy Path & Kiểm chứng Dữ liệu D1 SQLite Thật (`test_01_happy_path.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-HP-01` | Frontend Worker phục vụ `/config.json` (`api_base_url` khớp Backend, `no-store`), trang chủ `/` và fallback SPA | `frontend/worker/index.ts:6-17` | `CRITICAL` | `503.0 ms` | **PASSED** |
| `TC-HP-02` | Backend System probes (`/`, `/healthz`, `/ready`) & kiểm chứng `/.well-known/jwks.json` không lộ khóa bí mật RSA (`d,p,q`) | `system.controller.ts:10-32`, `auth.controller.ts:46` | `CRITICAL` | `665.7 ms` | **PASSED** |
| `TC-HP-03` | Đăng ký → Đăng nhập → Verify chữ ký RS256 JWT bằng JWKS thật → `/auth/me` & đối chiếu bảng `users`, `refresh_tokens` trong D1 | `auth.controller.ts:51-107`, `lib/crypto.ts` | `CRITICAL` | `817.6 ms` | **PASSED** |
| `TC-HP-04` | Xoay vòng Refresh Token (`revoked=1` token cũ, sinh token mới cùng `family_id`) → Đăng xuất (`204`) trong D1 | `auth.controller.ts:109-144`, `refresh-token.model.ts` | `HIGH` | `764.5 ms` | **PASSED** |
| `TC-HP-05` | Tạo Workspace → Thêm thành viên `EDITOR` & `VIEWER` → Kiểm tra danh sách/chi tiết & bảng `workspaces`, `workspace_members` trong D1 | `workspace.controller.ts:16-89`, `workspace.model.ts` | `CRITICAL` | `2084.1 ms` | **PASSED** |
| `TC-HP-06` | Tạo văn bản luật, tách cây `Chương→Điều→Khoản→Điểm`, đối chiếu SHA-256 `content_hash` trên cả `documents` & `document_versions(v1)` | `document.controller.ts:72-95`, `lib/outline.ts` | `CRITICAL` | `770.8 ms` | **PASSED** |
| `TC-HP-07` | Nhập tệp `.txt` UTF-8 và `.docx` ZIP/XML thật qua `multipart/form-data`, kiểm chứng bản ghi lưu trong D1 | `document.controller.ts:97-166`, `lib/docx.ts` | `HIGH` | `931.8 ms` | **PASSED** |
| `TC-HP-08` | Cập nhật văn bản (`PUT v1→v2`), kiểm tra `GET /versions` và `GET /outline?version=1` khác biệt đúng với `version=2` | `document.controller.ts:183-256`, `document.model.ts` | `HIGH` | `1440.0 ms` | **PASSED** |
| `TC-HP-09` | Giao tiếp HTTP TCP thật `lexide-backend` → `RealDownstreamAiServer` đối chiếu `DRAFT` với `CORPUS`; xác nhận D1 bất biến | `document.controller.ts:258-336`, `lib/ai-client.ts` | `CRITICAL` | `1053.8 ms` | **PASSED** |
| `TC-HP-10` | Xóa mềm Văn bản (`deleted_at IS NOT NULL`, `GET` trả `404`) & xóa mềm Workspace (`status='DELETED'`, trả `204`) trong D1 | `document.model.ts:182`, `workspace.model.ts:98` | `HIGH` | `1279.6 ms` | **PASSED** |

### 3.2 Nhóm 2 — Contract & Schema Violation (`test_02_contract_violation.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-CV-01` | `POST /auth/register` thiếu trường bắt buộc, sai kiểu `email`, biên mật khẩu `<8` hoặc `>128` ký tự → `400 VALIDATION_ERROR` | `validators/auth.validator.ts:3-17` | `HIGH` | `975.0 ms` | **PASSED** |
| `TC-CV-02` | Từ chối trường lạ (`additionalProperties: false`, VD: `role='ADMIN'`) chống Mass-Assignment trên mọi JSON API → `400` | `validators/*.validator.ts` | `HIGH` | `1372.5 ms` | **PASSED** |
| `TC-CV-03` | JSON cắt cụt cú pháp (`400 MALFORMED_JSON`) và JSON gốc `null` / `[]` / `123` (`400 VALIDATION_ERROR`, không bao giờ `500`) | `error-handler.ts:26`, `document.routes.ts:53` | `HIGH` | `1594.9 ms` | **PASSED** |
| `TC-CV-04` | Thiếu header `X-Workspace-Id` (`400 MISSING_WORKSPACE`) hoặc gửi UUID sai định dạng (`400 INVALID_WORKSPACE_ID`) | `middlewares/guards.ts:74-86` | `HIGH` | `759.5 ms` | **PASSED** |
| `TC-CV-05` | Path params `{workspaceId}` và `{documentId}` không phải UUID bị chặn `400` trên mọi route trước khi chạm D1 | `workspace.routes.ts:15`, `document.validator.ts:36` | `MEDIUM` | `1565.0 ms` | **PASSED** |
| `TC-CV-06` | `POST/PUT /documents` sai enum `kind`, `title > 300`, `content` rỗng, `PUT {}` hoặc chỉ có `change_note` → `400 VALIDATION_ERROR` | `validators/document.validator.ts:6-35` | `MEDIUM` | `1752.2 ms` | **PASSED** |
| `TC-CV-07` | Gửi `Content-Type: application/json` vào `POST /documents/import` → `415 UNSUPPORTED_MEDIA_TYPE` | `document.controller.ts:99-108` | `MEDIUM` | `720.3 ms` | **PASSED** |
| `TC-CV-08` | `POST /documents/import` thiếu field `file` (`MISSING_FILE`), file `.pdf` (`INVALID_DOCUMENT_FILE`), file trống (`EMPTY_DOCUMENT`) → `400` | `document.controller.ts:117-158` | `MEDIUM` | `1116.7 ms` | **PASSED** |
| `TC-CV-09` | Query phân trang & lọc vượt biên (`limit=0`, `limit=101`, `limit=abc`, `cursor` rác, `kind` sai, `version=0`) → `400` | `validators/common.validator.ts:4-19` | `MEDIUM` | `1778.8 ms` | **PASSED** |
| `TC-CV-10` | Truyền query không khai báo trong OpenAPI (`?kindd=DRAFT&unexpected_param=1`) trên `GET /documents` | `common.validator.ts:16`, `document.validator.ts:40` | `LOW` | `746.1 ms` | **FAILED** |
| `TC-CV-11` | Gửi `Content-Type: text/plain` mang chuỗi JSON vào `POST /documents/{id}/ai-review` | `routes/document.routes.ts:48-68` | `MEDIUM` | `971.3 ms` | **FAILED** |
| `TC-CV-12` | `POST /documents/{id}/ai-review` tự tham chiếu chính mình (`reference_document_id == documentId`) → `422 INVALID_REFERENCE_DOCUMENT` | `document.controller.ts:264-273` | `MEDIUM` | `921.9 ms` | **PASSED** |
| `TC-CV-13` | Kiểm tra chính xác biên `30.000` ký tự (`200 OK`) và `30.001` ký tự cộng dồn (`422 CONTENT_TOO_LARGE`) trên `/ai-review` | `document.controller.ts:283-292` | `MEDIUM` | `1435.9 ms` | **PASSED** |
| `TC-CV-14` | Biên `X-Correlation-Id` (128 ký tự giữ nguyên, 129 ký tự thay bằng UUID), `X-API-Version: 1.0.0` và CORS `OPTIONS` preflight | `src/app.ts:13-30` | `MEDIUM` | `497.6 ms` | **PASSED** |

### 3.3 Nhóm 3 — Idempotency & Toàn vẹn Replay (`test_03_idempotency.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-IDEM-01` | Gửi tuần tự 2 lần `POST /documents` cùng `Idempotency-Key` + cùng payload → trả cùng `id`, D1 chỉ tạo đúng 1 bản ghi | `controllers/idempotency.ts`, `document.model.ts:45` | `CRITICAL` | `912.7 ms` | **PASSED** |
| `TC-IDEM-02` | Kiểm tra response `201` khi replay từ Idempotency cache có bảo toàn header `Location` chuẩn OpenAPI hay không | `views/common.view.ts:17-25` | `MEDIUM` | `903.9 ms` | **FAILED** |
| `TC-IDEM-03` | Tái sử dụng `Idempotency-Key` nhưng thay đổi nội dung trên `POST /documents` → `409 IDEMPOTENCY_CONFLICT`, D1 giữ 1 dòng | `controllers/idempotency.ts:20-32` | `HIGH` | `928.5 ms` | **PASSED** |
| `TC-IDEM-04` | Tái sử dụng `Idempotency-Key` trên `POST /auth/register` với cùng `email`+`full_name` nhưng **khác `password`** | `controllers/auth.controller.ts:53` | `HIGH` | `381.8 ms` | **FAILED** |
| `TC-IDEM-05` | Bắn đồng thời 6 luồng trùng `Idempotency-Key` vào `POST /documents` trên tiến trình `workerd` đơn cục bộ | `idempotency.model.ts:21-31` | `HIGH` | `981.1 ms` | **PASSED*** |
| `TC-IDEM-06` | Gửi `Idempotency-Key` dài 256 ký tự (vượt `maxLength: 128` trong `openapi.yaml`) | `controllers/idempotency.ts:15` | `MEDIUM` | `736.7 ms` | **FAILED** |
| `TC-IDEM-07` | Dùng cùng chuỗi `Idempotency-Key` ở 2 Workspace khác nhau → cô lập đúng theo scope từng Workspace | `document.controller.ts:74` | `MEDIUM` | `1060.8 ms` | **PASSED** |
| `TC-IDEM-08` | Gửi trùng 2 lần `POST /api/v1/workspaces` kèm cùng `Idempotency-Key` khi client retry | `workspace.controller.ts:27-39` | `MEDIUM` | `748.4 ms` | **FAILED** |
| `TC-IDEM-09` | Gửi lặp `POST /auth/logout` (`204` × 2) và `DELETE /documents/{id}` (`200` rồi `404`, bảo toàn mốc `deleted_at` trong D1) | `auth.controller.ts:140`, `document.controller.ts:228` | `MEDIUM` | `1424.1 ms` | **PASSED** |

> *\*Lưu ý kỹ thuật `TC-IDEM-05`:* Trên 1 isolate `workerd` local đơn luồng, SQLite tuần tự hóa đủ nhanh nên 6 request tạo 1 dòng (`PASSED`), tuy nhiên trên Cloudflare Edge đa isolate phân tán, mẫu `SELECT` trước rồi `INSERT OR IGNORE INTO idempotency_keys` tại `idempotency.model.ts:27` vẫn tiềm ẩn nguy cơ ghi trùng nếu không bỏ `OR IGNORE`.

### 3.4 Nhóm 4 — Downstream Failure, Timeout (`>3s` / `>15s`) & Rollback (`test_04_downstream_resilience.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-DS-01` | Downstream AI trả HTTP `503`, `500`, `429` → Backend trả `503 AI_UNAVAILABLE` có kiểm soát; `/healthz` & CRUD vẫn chạy bình thường | `lib/ai-client.ts:191-196` | `CRITICAL` | `1562.4 ms` | **PASSED** |
| `TC-DS-02` | Giả lập Downstream AI chậm `4.2s` (`> 3s` SLA đề bài) → Kiểm tra fail-fast timeout 3s và khả năng cấu hình timeout | `lib/ai-client.ts:4,162` | `HIGH` | `5139.0 ms` | **FAILED** |
| `TC-DS-03` | Downstream AI treo `16.5s` (`> 15s` Hard Timeout) → `AbortSignal` cắt kết nối TCP ở ~15s, trả `503 timed out`, Worker không treo | `lib/ai-client.ts:182-189` | `CRITICAL` | `15949.0 ms` | **PASSED** |
| `TC-DS-04` | Slow-Body Drip: Downstream trả header `200 OK` ngay nhưng treo luồng body JSON quá ngưỡng timeout | `lib/ai-client.ts:198-203` | `MEDIUM` | `15936.7 ms` | **FAILED** |
| `TC-DS-05` | Downstream đóng sập TCP Socket đột ngột (Connection Reset) → Backend bắt gọn lỗi transport thành `503 AI_UNAVAILABLE` | `lib/ai-client.ts:184-189` | `HIGH` | `15928.6 ms` | **PASSED** |
| `TC-DS-06` | Downstream trả `200 OK` chứa HTML `502 Bad Gateway` hoặc JSON LLM bị cắt cụt → Backend chặn an toàn `503` | `lib/ai-client.ts:198-213` | `HIGH` | `1063.1 ms` | **PASSED** |
| `TC-DS-07` | Downstream trả JSON sai schema nghiệp vụ (`severity` lạ, `line` âm) → Zod Anti-Corruption Layer chặn thành `503` | `lib/ai-client.ts:44-68,214` | `HIGH` | `911.0 ms` | **PASSED** |
| `TC-DS-08` | Khởi chạy Worker thật không cấu hình `AI_API_KEY` → Fail-fast tức thì với `503`, 0 gói tin TCP gửi tới Downstream | `lib/ai-client.ts:154-160` | `MEDIUM` | `7606.9 ms` | **PASSED** |
| `TC-DS-09` | Kiểm chứng tính nguyên tử & bảo toàn trạng thái D1 (`documents` & `document_versions`) khi Downstream gặp sự cố | `document.model.ts:142-180` | `CRITICAL` | `956.2 ms` | **PASSED** |

### 3.5 Nhóm 5 — Concurrency, Race Conditions & State Machine (`test_05_concurrency_state.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-CONC-01` | 6 luồng `PUT /documents/{id}` đua song song: 0 lỗi `500`, chỉ trả `200` / `409 EDIT_CONFLICT`, chuỗi version trong D1 liên tục | `document.model.ts:142-180` | `CRITICAL` | `1128.4 ms` | **PASSED** |
| `TC-CONC-02` | Gửi No-op `PUT /documents/{id}` với `title` và `content` giống hệt hiện tại | `document.controller.ts:188-212` | `MEDIUM` | `926.8 ms` | **FAILED** |
| `TC-CONC-03` | Đua song song `DELETE` và `PUT` trên cùng văn bản (8 vòng đua) kiểm tra ghi đè lên văn bản đã xóa mềm trong D1 | `document.model.ts:159-192` | `MEDIUM` | `3903.4 ms` | **FAILED** |
| `TC-CONC-04` | 6 luồng `POST /auth/register` đua song song cùng 1 email (không `Idempotency-Key`) → đúng `1×201` và `5×409` (0 lỗi `500`) | `auth.controller.ts:58-88` | `HIGH` | `417.1 ms` | **PASSED** |
| `TC-CONC-05` | 6 luồng `POST /auth/refresh` đua song song cùng 1 single-use `refresh_token` | `auth.controller.ts:109-138`, `refresh-token.model.ts:36` | `HIGH` | `834.8 ms` | **FAILED** |
| `TC-CONC-06` | Phân trang Keyset Cursor (`GET /documents?limit=2`) qua 7 văn bản liên tiếp không trùng lặp, không bỏ sót bản ghi | `lib/cursor.ts`, `document.model.ts:81` | `MEDIUM` | `2409.4 ms` | **PASSED** |

### 3.6 Nhóm 6 — Multi-Tenant Isolation, RBAC & Logic Nghiệp vụ Biên (`test_06_rbac_isolation.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-SEC-01` | `OWNER` duy nhất gọi `POST /workspaces/{id}/members` hạ quyền chính mình xuống `VIEWER` | `workspace.controller.ts:62-89`, `workspace.model.ts:102` | `HIGH` | `776.0 ms` | **FAILED** |
| `TC-SEC-02` | Người dùng ngoài Workspace bị chặn `403 FORBIDDEN` trên mọi thao tác đọc/ghi văn bản & Workspace | `middlewares/guards.ts:89-99` | `CRITICAL` | `2003.0 ms` | **PASSED** |
| `TC-SEC-03` | Chống IDOR chéo Tenant: Dùng `X-Workspace-Id` của mình truy cập `documentId` của Tenant khác → `404`, D1 nguyên vẹn | `document.model.ts:117-126` | `CRITICAL` | `2191.7 ms` | **PASSED** |
| `TC-SEC-04` | Chống rò rỉ chéo Tenant qua `reference_document_id` trong `/ai-review` → `404`, 0 gói tin gửi tới Downstream AI | `document.controller.ts:274-281` | `CRITICAL` | `1661.7 ms` | **PASSED** |
| `TC-SEC-05` | Ma trận quyền `VIEWER`: Đọc `200 OK`, mọi thao tác ghi văn bản, AI Review & xóa Workspace bị chặn `403 FORBIDDEN` | `middlewares/guards.ts:106-124` | `CRITICAL` | `2488.6 ms` | **PASSED** |
| `TC-SEC-06` | Ma trận quyền `EDITOR`: Ghi văn bản & gọi AI `200/201`, nhưng xóa Workspace / thêm member bị chặn `403 FORBIDDEN` | `middlewares/guards.ts:114-124` | `HIGH` | `2207.4 ms` | **PASSED** |
| `TC-SEC-07` | Tìm kiếm `GET /documents?q=%` trên kho văn bản không chứa ký tự `%` (kiểm tra SQL `LIKE` wildcard escape) | `document.model.ts:91-95` | `MEDIUM` | `929.7 ms` | **FAILED** |
| `TC-SEC-08` | Sau khi xóa mềm Workspace (`DELETE /workspaces/{id}`), cả `OWNER` và `EDITOR` đều bị khóa truy cập văn bản (`403`) | `workspace.model.ts:17-36` | `HIGH` | `1768.1 ms` | **PASSED** |

### 3.7 Nhóm 7 — Boundary Limits, Upload Abuse, Unicode & Security Headers (`test_07_boundary_security.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-BND-01` | Gửi `POST /api/v1/documents` với chuỗi JSON `content` nặng `5.5 MB` (so với trần 5 MB của `/import`) | `document.validator.ts:14-18`, `src/app.ts` | `MEDIUM` | `963.9 ms` | **FAILED** |
| `TC-BND-02` | Upload file thô `> 5 MB` (`413`) và tệp `.docx` Zip Bomb nén 15 KB nhưng `word/document.xml` giải nén `11 MB` (`> 10 MB`) | `lib/docx.ts:69-75`, `document.controller.ts:145` | `MEDIUM` | `967.3 ms` | **FAILED** |
| `TC-BND-03` | Chặn tệp `.docx` giả mạo chữ ký ZIP (`PK\x03\x04`) hoặc tệp ZIP thiếu `word/document.xml` với `400 INVALID_DOCUMENT_FILE` | `lib/docx.ts:66-74` | `MEDIUM` | `887.2 ms` | **PASSED** |
| `TC-BND-04` | So sánh kết quả tách mục lục tiếng Việt (`Chương IV`, `Điều 10`, điểm `đ)`) giữa bảng mã Unicode NFC và tổ hợp NFD | `lib/outline.ts` | `MEDIUM` | `928.1 ms` | **FAILED** |
| `TC-BND-05` | Kiểm tra header `Cache-Control: no-store` và `X-Content-Type-Options: nosniff` trên response cấp token `/auth/login` | `views/auth.view.ts`, `src/app.ts` | `LOW` | `424.6 ms` | **FAILED** |

### 3.8 Nhóm 8 — Vòng đời RS256 JWT, Refresh Reuse & Real Rate Limiter (`test_08_auth_ratelimit.py`)
| Mã TC | Mô tả chi tiết bài kiểm thử | Module & Vị trí nguồn | Mức độ | Thời gian | Kết quả |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `TC-AUTH-01` | Chặn JWT giả mạo (`alg: none`, HS256 confusion, sửa payload RS256, header sai quy cách) → `401` + `WWW-Authenticate: Bearer` | `lib/crypto.ts`, `middlewares/guards.ts:35` | `CRITICAL` | `1544.5 ms` | **PASSED** |
| `TC-AUTH-02` | Đưa lại `refresh_token` cũ đã rotate (Reuse Attack) → trả `401 REFRESH_TOKEN_REUSED` & thu hồi toàn bộ `family_id` trong D1 | `auth.controller.ts:116-125` | `CRITICAL` | `958.1 ms` | **PASSED** |
| `TC-AUTH-03` | Refresh token hết hạn (`401 REFRESH_TOKEN_EXPIRED`) và User bị xóa khỏi D1 khi JWT còn hạn (`401 USER_NOT_FOUND`, không `500`) | `auth.controller.ts:126-133,148-151` | `HIGH` | `1163.7 ms` | **PASSED** |
| `TC-AUTH-04` | Burst 350 requests trên `wrangler dev` Rate Limiter thật (`300 req/60s`) kèm xoay `X-Forwarded-For` → chặn `429` + `Retry-After: 60` | `middlewares/guards.ts:10-33`, `wrangler.jsonc:21` | `HIGH` | `1573.8 ms` | **PASSED** |

---

## 4. Phân tích Nguyên nhân Gốc & Hướng Khắc phục 17 Lỗi Phát hiện Được

### Phần A — Nhóm 6 Lỗi CẦN SỬA GẤP (`Hotfix / v1.0.1` trước khi vận hành Production)

#### 1. `[TC-CONC-05]` Race Condition trên Single-Use Refresh Token cho phép cấp lọt 2 cặp JWT (`HIGH`)
- **Bằng chứng Log:** `statuses=[200, 401, 401, 401, 401, 200]` — 1 `refresh_token` dùng một lần nhưng khi gửi đồng thời đã cấp thành công **2 cặp `access_token` RS256 hợp lệ** (TTL 1 giờ).
- **Nguyên nhân gốc:** Tại `project/backend/src/controllers/auth.controller.ts:111-136` và `src/models/refresh-token.model.ts:36-38`, hàm `findRefreshTokenByHash` đọc `revoked = 0` trước rồi mới chạy `UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ? AND revoked = 0`, nhưng **không kiểm tra `result.meta.changes === 1`**. Hai request đọc cùng lúc đều thấy `revoked = 0` và đều chạy tiếp xuống `issueTokenPair()`.
- **Cách khắc phục:** Sửa `revokeActiveRefreshTokenByHash` trả về `(await stmt.run()).meta.changes === 1`. Nếu trả về `false` (đã bị luồng song song thu hồi trước đó vài mili-giây), lập tức gọi `revokeRefreshTokenFamily(c.env.DB, row.family_id)` và trả `401 refresh-token-reused`.

#### 2. `[TC-SEC-01]` Tự hạ quyền `OWNER` duy nhất làm mồ côi Workspace vĩnh viễn (`HIGH`)
- **Bằng chứng Log:** `POST /api/v1/workspaces/{id}/members` trả `HTTP 201 Created`, truy vấn D1 sau đó ghi nhận `COUNT(member_role = 'OWNER') = 0`. Workspace bị khóa chết vĩnh viễn (không ai còn quyền xóa Workspace hay thêm thành viên lại).
- **Nguyên nhân gốc:** `src/controllers/workspace.controller.ts:62-89` gọi thẳng `INSERT OR REPLACE INTO workspace_members` (`workspace.model.ts:107`) mà không kiểm tra xem `target.id` có phải là `workspaces.owner_user_id` (hoặc `OWNER` cuối cùng của Workspace) hay không.
- **Cách khắc phục:** Trong `WorkspaceController.addMember`, nếu `target.id === claims.sub` (hoặc `target.id === workspace.owner_user_id`) và `body.role !== "OWNER"`, trả `422` hoặc `409` (`Cannot demote the workspace owner`).

#### 3. `[TC-IDEM-04]` Băm thiếu `password` trong Idempotency của `POST /api/v1/auth/register` (`HIGH`)
- **Bằng chứng Log:** Request 2 gửi cùng `Idempotency-Key` nhưng đổi `password: "CompletelyDifferentPassword999!"` vẫn nhận `HTTP 201` thay vì `409 IDEMPOTENCY_CONFLICT`.
- **Nguyên nhân gốc:** Tại `src/controllers/auth.controller.ts:53`: `checkIdempotency(c, "POST:/api/v1/auth/register", `${email}:${full_name}`)` bỏ quên trường `password` và ghép chuỗi bằng dấu `:` không phân tách an toàn.
- **Cách khắc phục:** Đổi `payloadSeed` thành `JSON.stringify({ email, full_name, password })` (băm SHA-256 trong `checkIdempotency` nên không bao giờ lộ plaintext mật khẩu trong bảng `idempotency_keys`).

#### 4. `[TC-DS-02]` Vi phạm SLA Fail-Fast Timeout 3 giây & Hardcode cứng `15_000ms` khi gọi Downstream AI (`HIGH`)
- **Bằng chứng Log:** Khi `RealDownstreamAiServer` trễ `4.2s`, Backend chờ hết `4.38s` và trả `HTTP 200` thay vì ngắt ở ngưỡng SLA 3 giây.
- **Nguyên nhân gốc:** `src/lib/ai-client.ts:4,162` gán cứng `AI_REVIEW_TIMEOUT_MS = 15_000` và `DocumentController.aiReview` (`document.controller.ts:295`) không đọc biến cấu hình từ `c.env`.
- **Cách khắc phục:** Bổ sung biến môi trường `AI_TIMEOUT_MS` vào `Env` / `wrangler.jsonc` (ví dụ `3000` cho môi trường yêu cầu fail-fast 3s hoặc cấu hình linh hoạt theo từng môi trường) và truyền `timeoutMs: Number(c.env.AI_TIMEOUT_MS) || 3000` vào `requestAiLegalReview`.

#### 5. `[TC-CONC-03]` Race Condition giữa `DELETE` và `PUT` cho phép ghi đè & nâng version văn bản đã xóa mềm (`MEDIUM`)
- **Bằng chứng Log D1:** `doc=01a293fb-3644-72c9-9d45-3edcbdbf8aa5: deleted_at=2026-12-20T15:04:04.153Z nhưng vẫn bị PUT sửa lúc 2026-12-20T15:04:04.155Z lên v2`.
- **Nguyên nhân gốc:** `PUT` vượt qua `loadDocumentOr404` ngay trước khi `DELETE` gán `deleted_at`. Vì `softDeleteDocument` (`document.model.ts:189`) không tăng `version`, còn câu `UPDATE documents` trong `runUpdateBatch` (`document.model.ts:161-163`) thiếu điều kiện `AND deleted_at IS NULL`, nên `PUT` ghi đè thành công lên văn bản đã xóa và chèn thêm `version 2` vào `document_versions`.
- **Cách khắc phục:** Thêm `AND deleted_at IS NULL` vào `UPDATE documents` và sửa `softDeleteDocument` tăng `version = version + 1` (hoặc kiểm tra `results[0].meta.changes === 1`).

#### 6. `[TC-BND-01]` Thiếu giới hạn kích thước JSON `content` trên `POST/PUT /api/v1/documents` — Rủi ro R2 (`MEDIUM`)
- **Bằng chứng Log:** Payload JSON `5.5 MB` gửi vào `POST /api/v1/documents` trả `HTTP 201 Created` và ghi thẳng 5.5 MB vào D1 SQLite (trong khi `/documents/import` chặn chặt ở 5 MB với `413`).
- **Nguyên nhân gốc:** `createDocumentSchema` / `updateDocumentSchema` (`src/validators/document.validator.ts:16,27`) chỉ khai báo `z.string().min(1)` không có `.max()`, và `src/app.ts` chưa gắn middleware `bodyLimit`.
- **Cách khắc phục:** Gắn `bodyLimit({ maxSize: 2 * 1024 * 1024 })` cho các route JSON và thêm `.max(500_000)` ký tự cho trường `content` (đồng bộ tài liệu vào `openapi.yaml`).

---

### Phần B — Nhóm 11 Lỗi / Thiếu sót CÓ THỂ GIA HẠN (`Backlog v1.1`)

| # | Mã TC | Mức độ | Vị trí mã nguồn | Nguyên nhân gốc từ Log thực tế | Cách khắc phục ở bản `v1.1` |
| :-: | :--- | :---: | :--- | :--- | :--- |
| 7 | `TC-IDEM-02` | `MEDIUM` | `src/views/common.view.ts:17-25` | Replay `201` lần 2 trả `Location: None` (lần 1 trả `/api/v1/documents/<id>`) vì `renderCachedJson` chỉ lưu & phát lại `response_body` + `status_code`. | Lưu thêm cột `location` trong `idempotency_keys` (hoặc suy ra từ route + `id` trong JSON) và gán vào response headers. |
| 8 | `TC-IDEM-06` | `MEDIUM` | `src/controllers/idempotency.ts:15` | Gửi `Idempotency-Key` dài 256 ký tự vẫn trả `201`, lệch với `maxLength: 128` trong `openapi.yaml:1294`. | Kiểm tra `if (idemKey.length > 128)` ở đầu `checkIdempotency` để trả `400 VALIDATION_ERROR`. |
| 9 | `TC-IDEM-08` | `MEDIUM` | `src/controllers/workspace.controller.ts:27-39` | Gửi lặp `POST /api/v1/workspaces` cùng `Idempotency-Key` tạo 2 Workspaces trùng nhau trong D1. | Bổ sung `checkIdempotency(c, \`user:\${claims.sub}:POST:/api/v1/workspaces\`, JSON.stringify(body))` vào `WorkspaceController.create` và khai báo header trong `openapi.yaml`. |
| 10 | `TC-CV-11` | `MEDIUM` | `src/routes/document.routes.ts:48-68` | `POST /documents/{id}/ai-review` dùng `c.req.text()` thủ công nên nhận cả `Content-Type: text/plain` chứa JSON (trả `200`). | Khi `raw.trim().length > 0`, bắt buộc `c.req.header("content-type")` chứa `application/json`, nếu không trả `415 UNSUPPORTED_MEDIA_TYPE`. |
| 11 | `TC-DS-04` | `MEDIUM` | `src/lib/ai-client.ts:198-203` | Khi Downstream gửi header `200` ngay nhưng treo body JSON quá 15s, `await response.json()` bị abort nhưng khối `catch` gán nhầm thông điệp `"AI review provider returned a non-JSON response."`. | Trong `catch (err)` của `response.json()`, kiểm tra `err.name === "TimeoutError" \|\| err.name === "AbortError"` để ném đúng `"AI review request timed out."`. |
| 12 | `TC-CONC-02` | `MEDIUM` | `src/controllers/document.controller.ts:188-212` | Gửi `PUT` không thay đổi bất kỳ dữ liệu nào vẫn nâng `version` lên `2` và chèn bản ghi trùng hệt `content_hash` vào `document_versions`. | Nếu `!contentChanged` và mọi trường metadata giữ nguyên, trả thẳng `renderDocument(c, existing, 200)` mà không ghi phiên bản mới. |
| 13 | `TC-SEC-07` | `MEDIUM` | `src/models/document.model.ts:91-95` | Tìm kiếm `?q=%` khớp nhầm văn bản `"Luật Giao thông Đường bộ"` vì `LIKE '%...%'` không escape ký tự đại diện `%` và `_`. | Escape `opts.q.replace(/[\\\\%_]/g, "\\\\$&")` và dùng `title LIKE ? ESCAPE '\\'`. |
| 14 | `TC-BND-02` | `MEDIUM` | `src/lib/docx.ts:69-75`, `document.controller.ts:145` | Tệp `.docx` Zip Bomb (`word/document.xml` giải nén 11 MB > 10 MB) bị chặn an toàn nhưng trả `400 INVALID_DOCUMENT_FILE` thay vì `413 PAYLOAD_TOO_LARGE`, làm dòng `145-147` của `document.controller.ts` trở thành dead code. | Trong callback `filter` của `unzipSync` (`docx.ts:70`), đánh dấu cờ `exceededLimit = true` khi `file.originalSize > MAX_DOCX_XML_BYTES` và ném `new UploadTooLargeError()`. |
| 15 | `TC-BND-04` | `MEDIUM` | `src/lib/outline.ts` | Cùng văn bản luật tiếng Việt nhưng ở bảng mã Unicode tổ hợp (`NFD`) tách được `0 Điều, 0 Điểm` (trong khi `NFC` tách đúng `1 Điều, 2 Điểm`). | Gọi `const normalized = content.normalize("NFC");` ở đầu `parseVietnameseOutline` (và chuẩn hóa NFC khi lưu `content` để nhất quán `content_hash`). |
| 16 | `TC-BND-05` | `LOW` | `src/views/auth.view.ts`, `src/app.ts` | Response cấp token của `/api/v1/auth/login` thiếu `Cache-Control: no-store` và `X-Content-Type-Options: nosniff` (Rủi ro R7). | Gắn middleware `secureHeaders()` của Hono trong `src/app.ts` và thêm header `"cache-control": "no-store"` trong `renderTokenPair`. |
| 17 | `TC-CV-10` | `LOW` | `src/validators/common.validator.ts:16`, `document.validator.ts:40` | Truyền query sai tên `?kindd=DRAFT&unexpected_param=1` vẫn trả `200 OK` thay vì cảnh báo `400 VALIDATION_ERROR`. | Thêm `.strict()` vào `paginationQuerySchema`, `listDocumentsQuerySchema` và `documentVersionQuerySchema`. |
