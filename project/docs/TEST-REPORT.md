# Test Report — LexIDE (Tuần 15)

Ngày chạy: 22/12/2026 · Máy: Apple M4 (10 nhân, 16 GB) · Bun 1.3.13 · k6 2.4.0 · Bộ test viết theo slide **B8 – API Testing**.

## 1. Audit bộ test cũ: vì sao 100% pass mà vẫn có vấn đề

Bộ cũ có 66 test backend, tất cả đều xanh, nhưng để lọt 5 lỗi thật (mục 3).

| Vấn đề | Slide B8 | Đã xử lý |
|---|---|---|
| Chạy trên D1 **giả lập** bằng `bun:sqlite`, không có giới hạn 50 byte của `LIKE` như D1 thật | tr. 31, bài học ④ "mock giống thật nhưng test vẫn xanh" | Bỏ mock, chạy trên D1 + KV thật của `workerd` (`tests/helpers/api.ts`) |
| Chỉ thử đồng thời với `PUT`; chưa thử `Idempotency-Key`, refresh token, đăng ký | tr. 31, bài học ② | Thêm vào `known-bugs.test.ts` |
| Contract test không phát hiện server trả **thừa** field (vd `password_hash`) | tr. 11, sự cố #2 | Test cấm field ngoài spec, và có test kiểm chính bộ kiểm này |
| Collection Newman gần như chỉ có happy path | tr. 32, anti-pattern ① | Thêm folder `04b. Error cases` (400, 404, 401) |
| Load test không có think time, không có ngưỡng pass/fail | tr. 27, 35 | Thêm k6 có user flow, think time và threshold |
| Nhiều test trùng nhau, một test dài tới 180 dòng, khó giải thích | — | Backend 66 → 23 test, frontend 23 → 9 |

## 2. Kết quả theo tầng

| Tầng (slide tr. 4–5) | Câu hỏi | File / công cụ | Kết quả |
|---|---|---|---|
| ① Unit | Hàm tính đúng chưa? | `unit.test.ts` | 4/4 |
| ② Integration | Endpoint + DB thật có đúng 3 lớp Protocol, Schema, Business rule? | `integration.test.ts` | 9/9 |
| ③ Contract | Server có đúng với `openapi.yaml`? | `contract.test.ts` + `redocly lint` + `contract-diff.ts` | 3/3, lint hợp lệ |
| Security | Kẻ tấn công có vào được không? | `security.test.ts` (S1–S5) | 6/6 |
| Kiến trúc | SQL có chỉ nằm trong `models/`? | `mvc-layers.test.ts` | 1/1 |
| ④ E2E | Một user journey có chạy trên server thật? | Newman; `e2e.sh` | 29/29 request, 62/62 assertion; `e2e.sh` pass |
| ⑤ Performance | Chịu được bao nhiêu tải trước khi vượt SLO? | k6 | Xem [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md) mục 5 |
| **Lỗi đang mở** | Hành vi đúng mà server **chưa đạt** | `known-bugs/known-bugs.test.ts` | **0/5 (đỏ có chủ đích)** |
| Frontend | Store, API client, diff, Worker | `bun test` | 9/9 |

Số phép kiểm tra và thời gian của từng bộ test nằm ở `evidence/week15/tests-by-suite.txt`: backend 158, frontend 122, cộng E2E 62 là 342. Coverage theo tầng nằm ở `evidence/week15/coverage-by-layer.txt`. Gộp theo số dòng thì backend đạt 93,1%; con số 96,64% dưới đây là số `bun` in ra, tính trung bình theo file.

Coverage theo dòng: backend **96,64%** (bộ cũ 97,70%), frontend **70,95%** (bộ cũ 85,02%).

**Test xanh có đáng tin không?** Nhóm cố tình phá code ở 8 chỗ trên một bản sao, bộ test bắt được cả 8: quay lại `SELECT *`, bỏ lọc workspace (IDOR), không bắt xung đột ghi, sai điều kiện con trỏ phân trang, cho VIEWER ghi, tin `X-Forwarded-For`, lộ `password_hash`, không thu hồi chuỗi refresh token.

## 3. Lỗi đang mở

Chạy `bun run test:bugs` trong `backend/`. Các test này đỏ ở cả 3 lần chạy liên tiếp. CI có chạy nhưng không chặn deploy.

| # | Tình huống | Mong đợi | Thực tế | Nguyên nhân | Hướng sửa |
|---|---|---|---|---|---|
| BUG-1 | 3 `POST /documents` đồng thời, cùng `Idempotency-Key` | 1 văn bản | 3 văn bản | Kiểm tra key rồi mới ghi; `INSERT OR IGNORE` nuốt mất xung đột | Bỏ `OR IGNORE` để batch rollback, sau đó trả lại response đã lưu |
| BUG-2 | 3 lần refresh đồng thời cùng một token | 1 lần `200` | 3 lần `200` | Không xem `UPDATE … WHERE revoked = 0` có đổi dòng nào không | Kiểm `meta.changes === 1` rồi mới cấp token |
| BUG-3 | 3 lần đăng ký đồng thời cùng email | `201, 409, 409` | `201, 500, 500` | Không bắt lỗi `UNIQUE` | Bắt lỗi và trả `409 EMAIL_EXISTS` |
| BUG-4 | `?q=` dài hơn 48 byte (khoảng 40 ký tự tiếng Việt), spec cho phép 200 ký tự | `200` | `500` | D1 giới hạn mẫu `LIKE` 50 byte | Dùng `instr(lower(title), lower(?))` |
| BUG-5 | `?q=%`, `?q=_`, `?q=` ký tự NUL | Tìm đúng ký tự | Trả về mọi văn bản | Không escape ký tự đại diện | Dự kiến hết khi đổi sang `instr` ở BUG-4 |

## 4. Chưa được kiểm thử

1. **D1 và rate limiter trên production.** Test chạy trên `workerd` local, chưa đo độ trễ mạng và rate limit theo từng PoP.
2. **Soak test.** Kịch bản có sẵn (`run-k6.sh soak`, 30 phút) nhưng chưa chạy, nên chưa kết luận được về rò rỉ bộ nhớ.
3. **Chất lượng nội dung AI.** Chỉ kiểm hợp đồng và cách xử lý khi LLM lỗi.
4. **Giao diện trên trình duyệt thật.** Chưa có Playwright; kiểm tay theo `DEMO-RUNBOOK.md`.

## 5. Chạy lại

```bash
cd project/backend && bun run test             # 23 test, khoảng 2 giây
cd project/backend && bun run test:bugs        # 5 lỗi đang mở (đỏ)
./project/scripts/test-report.sh               # tất cả, kèm coverage và lint
./project/scripts/run-local-evidence.sh        # E2E bằng Newman
./project/scripts/load/run-k6.sh load          # k6: smoke | load | stress | spike | soak
```

Log thô: `docs/evidence/week15/*.txt` và `docs/evidence/week15/k6/`.
