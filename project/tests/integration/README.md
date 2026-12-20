# LexIDE — Real-Runtime Zero-Mock Integration Test Suite (`Pytest`)

Bộ kiểm thử tích hợp độc lập (fallback / săn lỗi hệ thống) đặt tại `project/tests/integration/`, tách biệt hoàn toàn với `project/backend/tests/` để giữ nguyên pipeline [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml).

## 1. Đặc điểm Kiến trúc Kiểm thử (0% Mock)
- **Không mock HTTP, không mock DB/KV, không gọi `app.request()` in-process:**
  - Tự động khởi chạy 2 Cloudflare Workers thật bằng `wrangler dev` (`workerd`):
    - `lexide-frontend` (SPA + `/config.json`)
    - `lexide-backend` (REST API `/api/v1/*` + RS256 JWKS + Rate Limiter)
  - Khởi chạy **Real Multi-Threaded TCP HTTP Server** (`helpers/downstream_ai_server.py`) đóng vai Downstream AI Provider (Service B) để giả lập độ trễ `> 3s`, `> 15s`, slow-body drip, `503/500/429`, ngắt socket TCP, HTML rác và sai schema.
  - Đọc trực tiếp tệp **SQLite vật lý** của Cloudflare D1 trên đĩa (`helpers/d1_inspector.py`) để kiểm chứng trạng thái thực tế và rollback.
  - Đối chiếu 100% cấu trúc JSON response, kiểu dữ liệu và protocol headers với nguồn chuẩn [`project/backend/contracts/openapi.yaml`](../../backend/contracts/openapi.yaml) (`helpers/openapi_validator.py`).
- **Chẩn đoán lỗi tách bạch theo Module & Mức nghiêm trọng:** Mỗi test case gắn `@tc_meta(...)` chỉ rõ `tc_id`, `target_module`, `source_location`, `severity` (`CRITICAL` / `HIGH` / `MEDIUM` / `LOW`), quyết định `SỬA GẤP` hay `GIA HẠN ĐƯỢC` và hướng khắc phục.

## 2. Cấu trúc Tệp Test (65 Test Cases / 8 Nhóm)
| Tệp | Nhóm kiểm thử | Số TC |
| :--- | :--- | :---: |
| `test_01_happy_path.py` | Nhóm 1: Happy Path xuyên 2 Workers + Downstream TCP AI + D1 SQLite thật | 10 |
| `test_02_contract_violation.py` | Nhóm 2: Vi phạm Hợp đồng OpenAPI 3.1.0, Kiểu dữ liệu, Media-Type & Headers | 14 |
| `test_03_idempotency.py` | Nhóm 3: Idempotency tuần tự, Replay Headers, Payload Hash & Race đồng thời | 9 |
| `test_04_downstream_resilience.py` | Nhóm 4: Downstream Failure (`503`), Timeout (`>3s`, `>15s`, slow-body) & D1 Rollback | 9 |
| `test_05_concurrency_state.py` | Nhóm 5: Concurrency, Race Conditions (`PUT`, `DELETE`, `register`, `refresh`) & Cursor | 6 |
| `test_06_rbac_isolation.py` | Nhóm 6: Multi-Tenant Isolation, IDOR, RBAC (`OWNER`/`EDITOR`/`VIEWER`) & SQL Wildcard | 8 |
| `test_07_boundary_security.py` | Nhóm 7: Giới hạn Payload, Upload Abuse (Zip Bomb, Fake DOCX), Unicode NFC/NFD & Headers | 5 |
| `test_08_auth_ratelimit.py` | Nhóm 8: RS256 JWT Forgery, Refresh Reuse Family Revocation & Real Rate Limiter | 4 |

## 3. Cách Chạy Thực tế

### Yêu cầu trước khi chạy
1. Cài dependencies cho Wrangler và build tĩnh cho `lexide-frontend` (1 lần):
   ```bash
   (cd project/backend && npm install --no-package-lock)
   (cd project/frontend && npm install --no-package-lock && npx vite build)
   ```
2. Khởi tạo môi trường Python (`>= 3.10`) và cài đặt `requirements.txt`:
   ```bash
   cd project/tests/integration
   python -m venv .venv
   # Windows PowerShell:
   .\.venv\Scripts\pip install -r requirements.txt
   # Linux / macOS:
   ./.venv/bin/pip install -r requirements.txt
   ```

### Chạy toàn bộ 65 Test Cases và xuất Log Bằng chứng
```powershell
# Windows PowerShell (từ thư mục gốc repo):
& project\tests\integration\.venv\Scripts\pytest.exe project\tests\integration `
    --junitxml=project\tests\integration\evidence\junit-integration.xml `
    | Tee-Object -FilePath project\tests\integration\evidence\pytest-detailed-run.txt
```
```bash
# Linux / macOS:
./project/tests/integration/.venv/bin/pytest project/tests/integration \
    --junitxml=project/tests/integration/evidence/junit-integration.xml \
    | tee project/tests/integration/evidence/pytest-detailed-run.txt
```

## 4. Tệp Log & Bằng chứng Lưu trữ (`evidence/`)
- `pytest-detailed-run.txt`: Log terminal đầy đủ từng bài test kèm khung `[CHẨN ĐOÁN MODULE & MỨC ĐỘ NGHIÊM TRỌNG]` cho mọi ca `FAIL`.
- `test-results-summary.json`: Dữ liệu tổng hợp JSON toàn bộ 65 TCs (thời gian chạy, kết quả, phân loại theo Severity & Triage).
- `http-db-trace.jsonl`: Nhật ký từng gói tin HTTP (`X-Correlation-Id`, latency, status) và từng câu truy vấn SQLite vật lý trên D1.
- `junit-integration.xml`: Báo cáo chuẩn JUnit XML tích hợp CI/Test Viewer.
- `wrangler-backend-runtime.txt` & `wrangler-frontend-runtime.txt`: Log tiến trình `workerd` thực tế của 2 Cloudflare Workers.
