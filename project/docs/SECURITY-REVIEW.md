# Security Review — LexIDE Backend (Tuần 15)

Phạm vi: `lexide-backend` (Cloudflare Worker, Hono, D1, KV) — 18 operation trong `contracts/openapi.yaml`.
Phương pháp: đọc mã nguồn guard/controller/model + **kiểm thử tấn công tự động** trong
[`backend/tests/security.test.ts`](../backend/tests/security.test.ts) (6 test, 36 assertion) + audit log Newman.

Chạy lại:

```bash
./project/scripts/test-report.sh security
```

Bằng chứng: `docs/evidence/week15/security-tests.txt`, ảnh `docs/evidence/week15/02-terminal-security-suite.jpg`.

---

## 1. Authentication (S1)

| Kiểm soát | Hiện trạng | Bằng chứng |
|---|---|---|
| Token | JWT **RS256**, khoá RSA 2048 sinh trong KV, public key công bố tại `/.well-known/jwks.json` | `lib/crypto.ts` |
| Chống algorithm confusion | `jwtVerify(..., { algorithms: ["RS256"], issuer })` — token `alg=none` và HS256 bị từ chối | S1 |
| Chống sửa payload | Đổi `role`/`sub` trong payload → chữ ký sai → 401 | S1 |
| Hết hạn | Token ký bằng đúng khoá server nhưng `exp` quá khứ → 401 | S1 |
| Header sai định dạng | Thiếu / `Basic` / `Bearer` rỗng / có khoảng trắng → 401 `UNAUTHORIZED` | S1 |
| Refresh token | Opaque, lưu **hash**, xoay vòng (rotation) + phát hiện tái sử dụng → thu hồi cả family; logout thu hồi | `integration.test.ts` (phiên đăng nhập). **Còn lỗi khi refresh đồng thời: R8** |
| Dò tài khoản | Sai mật khẩu và email không tồn tại trả **cùng** 401, cùng `detail` | S1 |
| Lưu mật khẩu | PBKDF2-SHA256, 100 000 vòng, salt 16 byte ngẫu nhiên, so sánh hằng thời gian | `hashPassword`, `timingSafeEqualStrings` |

## 2. Authorization & truy cập chéo dữ liệu (S2)

Mô hình: multi-tenant theo **Workspace**; vai trò `OWNER` / `EDITOR` / `VIEWER`.

| Lớp kiểm tra | Cách làm |
|---|---|
| Tenant | `requireWorkspaceAccess`: `X-Workspace-Id` phải là UUID **và** người gọi là thành viên → nếu không: 403 |
| Đối tượng (object-level) | Mọi query document đều có `WHERE id = ? AND workspace_id = ?` → không thể lấy document của workspace khác dù biết ID |
| Vai trò | `requireWorkspaceWrite` (OWNER/EDITOR) cho POST/PUT/DELETE/import/ai-review; `requireWorkspaceOwner` cho xoá workspace, thêm thành viên |

Kịch bản tấn công đã minh hoạ (đều **bị chặn**):

| # | Kịch bản | Kết quả |
|---|---|---|
| A1 | Bob GET/DELETE workspace của Alice, tự thêm mình làm OWNER | 403 `FORBIDDEN` ×3 |
| A2 | Bob gửi `X-Workspace-Id` = workspace của Alice để đọc/sửa/xoá document | 403 `FORBIDDEN` ×3 |
| A3 | Bob dùng **workspace của chính mình** + `documentId` của Alice (IDOR kinh điển) | 404 `DOCUMENT_NOT_FOUND` ×3; nội dung của Alice không đổi |
| A4 | VIEWER tạo/sửa/xoá document, gọi AI review, xoá workspace | 403 `FORBIDDEN` ×5; đọc vẫn 200 |
| A5 | Hai PUT song song trên cùng version (lost update) | 1×200, 1×409 `EDIT_CONFLICT`; lịch sử đúng version 1, 2 |

> A3 trả **404** thay vì 403 là có chủ đích: không tiết lộ rằng ID đó tồn tại ở tenant khác.

## 3. Input validation (S3)

- Zod `.strict()` cho mọi body/query/param → field lạ (`is_admin: true`), enum sai, email sai, JSON hỏng → **400** Problem Details (không bao giờ 500).
- ID dạng UUID được kiểm tra trước khi chạm DB (`not-a-uuid`, `1 OR 1=1` trong header → 400).
- **SQL injection**: mọi query dùng `prepare().bind()`; payload `' OR '1'='1`, `'; DROP TABLE documents; --` trong `?q=` trả 0 kết quả, bảng còn nguyên.
- **XSS**: API chỉ trả `application/json`; frontend render qua Svelte (auto-escape).
- Upload: ≤ 5 MB, chỉ `.txt`/`.docx`, XML giải nén ≤ 10 MB (chống zip-bomb), Content-Type sai → 415.

## 4. Xử lý thông tin nhạy cảm (S4)

- Response của register/login/me **không** chứa `password`, `hash`, `salt` (test quét regex).
- JWKS chỉ có khoá công khai — không có tham số `d, p, q, dp, dq, qi`.
- Lỗi 500 trả thông điệp chung, không lộ stack trace; log chỉ ghi `error_name`.
- Log JSON có cấu trúc: `correlation_id`, method, **route template** (không phải path thô), status, thời gian, `workspace_id`. Audit Newman xác nhận **không có credential nào** xuất hiện trong log (`run-local-evidence.sh`).

## 5. Rate limiting & logging (S5)

- Cloudflare Rate Limiting binding: **300 request / 60 s / IP** trên `/api/*`, vượt ngưỡng → 429 + `Retry-After: 60` + Problem Details.
- **Lỗ hổng đã sửa trong tuần 15** (commit `413b849`): key trước đây lấy `cf-connecting-ip ?? x-forwarded-for`. `X-Forwarded-For` do client tự đặt nên kẻ tấn công có thể đổi key mỗi request để vượt giới hạn (ví dụ brute-force login). Nay chỉ tin `cf-connecting-ip` (do edge Cloudflare gắn, client không giả được). Test: S5.
- Brute-force login: sau khi hết hạn mức → 429 liên tiếp (test S5); kịch bản thật trên `wrangler dev` xem `PERFORMANCE-REPORT.md` → phần rate limiter.
- Mỗi response có `X-Correlation-Id`, trùng với `correlation_id` trong body lỗi và trong log → truy vết sự cố.

## 6. Tổng hợp rủi ro còn lại & khuyến nghị

| # | Rủi ro | Mức | Hiện trạng | Khuyến nghị |
|---|---|---|---|---|
| R1 | Spoof `X-Forwarded-For` vượt rate limit | Cao | **Đã sửa** (`413b849`) | — |
| R2 | Body JSON `content` không giới hạn độ dài → 1 request có thể ghi nhiều MB vào D1 | Trung bình | Chỉ có `min(1)` | Thêm `max()` (ví dụ 1 MB) cho `content` và `bodyLimit` middleware |
| R3 | Access token vẫn hợp lệ tới khi hết hạn sau logout (JWT stateless, TTL 1 h) | Trung bình | Refresh token đã bị thu hồi | Rút TTL xuống 15 phút hoặc denylist `jti` trong KV |
| R4 | `ALLOWED_ORIGIN = "*"` ở cấu hình production | Thấp | Dùng Bearer header (không cookie) nên không có CSRF | Đặt đúng origin frontend `https://lexide-frontend.nampe.workers.dev` |
| R5 | Rate limit theo IP, một bucket chung cho mọi route | Thấp | Người dùng sau NAT chia sẻ hạn mức; login không có khoá theo tài khoản | Thêm limiter riêng cho `/auth/login` theo `email` + IP |
| R6 | PBKDF2 100k vòng thấp hơn khuyến nghị OWASP 2023 (600k cho SHA-256) | Thấp | Giới hạn CPU của Workers | Giữ 100k nhưng lưu `iterations` cùng hash để nâng cấp dần; hoặc dùng Argon2id qua WASM |
| R7 | Chưa có security headers (`X-Content-Type-Options`, `Cache-Control: no-store` cho response có token) | Thấp | API JSON thuần | Thêm `hono/secure-headers` và `no-store` cho `/auth/*` |
| R8 | Một refresh token đổi được nhiều cặp token nếu gửi **đồng thời** → token bị đánh cắp có thể lọt qua cơ chế phát hiện dùng lại | Cao | Chưa sửa, tái hiện bằng `bun run test:bugs` (BUG-2) | Chỉ cấp token khi `UPDATE … WHERE revoked = 0` đổi đúng 1 dòng |
