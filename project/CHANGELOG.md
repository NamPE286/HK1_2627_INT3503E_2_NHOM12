# Changelog — LexIDE

Định dạng theo [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/), đánh phiên bản theo [SemVer](https://semver.org/lang/vi/). Phiên bản API (`/api/v1`, `info.version`) và git tag dùng chung một số hiệu. Chính sách thay đổi: [`docs/LIFECYCLE-PLAN.md`](./docs/LIFECYCLE-PLAN.md).

## [Unreleased]

### Added
- Header `X-API-Version` (SemVer của contract, hiện là `1.0.0`) trên mọi response: 2xx, 4xx/5xx và CORS preflight. Header có trong `Access-Control-Expose-Headers` nên browser đọc được. OpenAPI khai báo `components.headers.ApiVersion` cho cả 34 response. Đây là thay đổi tương thích ngược: `contract-diff.ts` không báo breaking.
- `scripts/check-version.sh` kiểm thêm `API_VERSION` trong `backend/src/lib/version.ts`.

- **2 route v2 chạy song song với v1**: `GET /api/v2/documents/{id}` (metadata và mục lục, không có `content`) và `GET /api/v2/documents/{id}/content` (`text/plain`, có `ETag`, trả `304` khi chưa đổi). Lý do: v1 luôn trả cả nội dung, kể cả khi client chỉ cần metadata; bỏ field `content` là breaking change nên phải lên major. Route v2 trả `X-API-Version: 2.0.0`. Demo: `scripts/demo-v2.sh`.
- Load test bằng k6 (`scripts/load/k6.js`, `run-k6.sh`): smoke, load, stress, spike, soak, có ngưỡng SLO.
- `bun run test:bugs`: 5 lỗi đang mở, tái hiện được trên D1 thật (xem `docs/TEST-REPORT.md` mục 3). CI chạy nhưng không chặn.

### Deprecated
- `GET /api/v1/documents/{id}`: deprecated từ 01/01/2027, ngừng ngày 30/06/2027. Response có header `Deprecation`, `Sunset`, `Link`; v1 vẫn chạy như cũ.

### Changed
- Viết lại test backend theo 5 tầng của slide B8 và chạy trên D1 thật thay cho mock: 66 → 23 test. Frontend 23 → 9.

### Removed
- CD bỏ bước `Verify AI_API_KEY` (`check-ai-key.sh`). Key vẫn được kiểm ở job `Verify AI_API_KEY` của CI, và CD chỉ chạy khi CI xanh.

## [1.0.0] — 2026-12-15 · Final release (Tuần 15)

Bản phát hành chính thức đầu tiên của hợp đồng `/api/v1` (23 operation trên 18 path).

### Added
- Xác thực RS256 JWT + JWKS, refresh token rotation có phát hiện token bị dùng lại, `Idempotency-Key` cho đăng ký và tạo văn bản.
- Workspace nhiều thành viên với vai trò `OWNER | EDITOR | VIEWER`; `VIEWER` bị khóa toàn bộ thao tác ghi và AI (`403`) (#13, PR #23).
- Kho văn bản `CORPUS | DRAFT`: CRUD, tìm kiếm/lọc, phân trang keyset cursor (#14, PR #24), nhập `.txt`/`.docx`, tự tăng phiên bản, tách mục lục Chương → Điều → Khoản → Điểm.
- `POST /documents/{id}/ai-review`: rà soát AI bằng một lời gọi đồng bộ, trả `503` khi AI lỗi mà không ảnh hưởng các chức năng khác (#12).
- Web IDE SvelteKit: bảng PROBLEMS, so sánh phiên bản, hiển thị lỗi RFC 9457 kèm `X-Correlation-Id` (#15).
- Tuần 15:
  - Bộ test bảo mật `security.test.ts` (10 ca, S1–S5).
  - Load test `scripts/load/` (6 kịch bản, p50/p95/p99).
  - Cổng CI phát hiện breaking change `backend/scripts/contract-diff.ts`.
  - `scripts/quickstart.sh`.
  - Tài liệu Redoc HTML `docs/api/index.html`.
  - Báo cáo `TEST-REPORT`, `SECURITY-REVIEW`, `PERFORMANCE-REPORT`, `LIFECYCLE-PLAN`, `API-GUIDE`.

### Changed
- `PUT /documents/{id}` có thêm response `409 EDIT_CONFLICT` (thay đổi tương thích, minor).
- `GET /documents` chỉ đọc các cột tóm tắt, bỏ `content` và `outline_json`: thông lượng tăng từ 19 lên 497 req/s, p50 giảm từ 2 558 ms xuống 99 ms (`a7134dc`).

### Fixed
- Hai `PUT` đồng thời vào cùng văn bản từng gây `500` (0,9–3,8% số request khi chạy tải). Đã sửa bằng optimistic concurrency, giờ trả `409` (`04bb05d`).
- Postman collection bị mất test cấp collection về Problem Details và Bearer (`25efc84`).

### Security
- Khóa rate limit chỉ lấy từ `CF-Connecting-IP`, bỏ `X-Forwarded-For` vì client tự giả mạo được, dùng nó có thể vượt giới hạn brute-force (rủi ro R1, `413b849`).

## Lịch sử trước 1.0.0 (không gắn tag)

| Mốc | Thay đổi kiến trúc chính | PR / commit |
|---|---|---|
| Tuần 11–12 | Thử nghiệm đề tài TrafficLex → LexImpact (Elysia + React) | PR #1–#3 |
| Tuần 13 | Chuyển sang LexIDE SOA: 3 backend Worker (gateway, identity, library) + Service Bindings + Queues; frontend SvelteKit IDE | PR #4–#11 |
| Tuần 14 | Gộp về 2 Worker theo Modular Monolith MVC, dùng 1 D1 và 1 KV; AI một lời gọi; CI/CD GitHub Actions | `e18c533`, `395291d`, PR #23, #24 |
| Tuần 15 | Bảo đảm chất lượng: test, bảo mật, hiệu năng, vòng đời API, tài liệu cho developer | `413b849` … |
