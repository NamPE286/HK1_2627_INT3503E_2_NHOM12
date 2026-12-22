# Performance Report — LexIDE Backend (Tuần 15)

## 1. Điều kiện thực nghiệm

| Mục | Giá trị |
|---|---|
| Môi trường | `wrangler dev` 4.170.0 (workerd) + D1 local (SQLite), cùng máy với load generator |
| Máy | Apple M4, 10 nhân, 16 GB RAM, macOS · Bun 1.3.13 |
| Công cụ | [`scripts/load/load.ts`](../scripts/load/load.ts) — closed model, mỗi VU gửi request liên tục không think time |
| Dữ liệu | 1 workspace, **50 văn bản × ~64 KB** (Chương/Điều/Khoản/Điểm) seed trước mỗi lượt |
| Thời lượng | 30 s / lượt; burst 10 s |
| Rate limiter | Tắt ở các lượt đo thông lượng (bỏ binding `RATE_LIMITER`); bật ở lượt burst (300 req/60 s/key) |

| Workload | Tỉ lệ |
|---|---|
| `read` | 70 % `GET /documents?limit=50` · 20 % `GET /documents/{id}` · 10 % `GET /documents/{id}/outline` |
| `write` | 50 % `POST /documents` · 50 % `PUT /documents/{id}` |
| `mixed` | 80 % read · 20 % write |
| `list` | 100 % `GET /documents?limit=50` |
| `login` | 100 % `POST /auth/login` (PBKDF2 100 000 vòng) |
| `burst` | 100 % `GET /auth/me`, rate limiter bật |

Error rate = lỗi mạng + 5xx + 4xx ngoài dự kiến. 409 `EDIT_CONFLICT` (hai VU sửa cùng văn bản) và 429 ở burst là hành vi đúng nên không tính là lỗi.

```bash
./project/scripts/load/run-load.sh           # toàn bộ ma trận (~5 phút)
./project/scripts/load/run-load.sh compare   # GET /documents trước/sau khi sửa
```

## 2. Kết quả (sau khi sửa)

| Lượt | VUs | Requests | Throughput | p50 | p95 | p99 | Error |
|---|---|---|---|---|---|---|---|
| read | 10 | 12 779 | 425.8 req/s | 22.7 ms | 28.0 ms | 33.4 ms | 0 % |
| read | 50 | 13 703 | 455.8 req/s | 106.8 ms | 123.6 ms | 140.8 ms | 0 % |
| read | 100 | 14 242 | 473.5 req/s | 209.8 ms | 235.0 ms | 254.9 ms | 0 % |
| write | 10 | 9 431 | 314.2 req/s | 31.8 ms | 44.8 ms | 52.5 ms | 0 % (91 × 409) |
| write | 50 | 10 065 | 334.7 req/s | 149.1 ms | 178.0 ms | 193.5 ms | 0 % (392 × 409) |
| mixed | 50 | 14 032 | 466.6 req/s | 105.5 ms | 130.2 ms | 156.0 ms | 0 % (26 × 409) |
| list | 50 | 14 445 | 481.1 req/s | 101.8 ms | 118.5 ms | 134.0 ms | 0 % |
| login | 10 | 3 972 | 132.2 req/s | 74.1 ms | 83.7 ms | 100.3 ms | 0 % |
| burst (limiter ON) | 20 | 17 655 | 1 763.9 req/s | 9.8 ms | 18.4 ms | 24.8 ms | 297 × 200, 17 358 × 429 |

Nhận xét:
- Thông lượng đọc bão hoà ở **~470 req/s**: tăng VU từ 50 lên 100 chỉ tăng thông lượng 4 % nhưng p50 gấp đôi. Đây là giới hạn của một tiến trình workerd + SQLite local; trên Cloudflare, Worker tự scale theo request, còn D1 là điểm nghẽn tiếp theo.
- `login` chậm hơn hẳn (~74 ms, 132 req/s) do PBKDF2 100k vòng. Đây là đánh đổi có chủ đích để chống brute-force (xem SECURITY-REVIEW R6).
- Rate limiter: đúng **297/300** request đầu được phục vụ, sau đó 429 + `Retry-After: 60`.

## 3. Vấn đề hiệu năng #1 — `GET /documents` dùng `SELECT *`

**Phát hiện:** lượt đo đầu tiên (trước khi sửa) cho thấy toàn bộ workload đọc rất chậm.

| Lượt (trước khi sửa) | Throughput | p50 | p95 |
|---|---|---|---|
| read-10 | 16.5 req/s | 588.8 ms | 875.2 ms |
| read-50 | 13.3 req/s | 3 521 ms | 6 657 ms |
| read-100 | 13.9 req/s | 7 174 ms | 8 265 ms |
| list-50 | 11.4 req/s | 4 222 ms | 5 086 ms |

**Nguyên nhân:** `listDocuments` chạy `SELECT * FROM documents …` nên đọc cả `content` và `outline_json` (~64 KB+ mỗi dòng, tức ~3 MB cho 50 dòng), trong khi view danh sách bỏ hết hai cột này. Gần như toàn bộ thời gian là đọc và chuyển dữ liệu thừa từ D1.

**Giải pháp** (commit `a7134dc`): chỉ `SELECT` các cột metadata (`DocumentSummaryRow`), view tách thành `formatDocumentSummary` / `formatDocument`. Có test hồi quy trong `integration.test.ts` (`listDocuments` không được trả `content`).

**Kết quả** (`run-load.sh compare`, cùng điều kiện, 50 VUs, 30 s):

| | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|
| Trước (`SELECT *`) | 19.0 req/s | 2 558 ms | 2 968 ms | 2 968 ms |
| Sau (cột metadata) | 496.9 req/s | 99.3 ms | 111.2 ms | 127.3 ms |
| **Cải thiện** | **×26** | **−96 %** | **−96 %** | **−96 %** |

## 4. Vấn đề #2 — ghi đồng thời trả 500

Lượt `write` trước khi sửa có **0.92 % (10 VUs) và 3.83 % (50 VUs) lỗi 500**, tất cả ở `PUT /documents/{id}`. Hai request cùng đọc version N rồi cùng ghi `document_versions(N+1)` nên vi phạm khoá chính.

Sửa (commit `04bb05d`): `UPDATE … WHERE version = N` (optimistic concurrency) và ánh xạ lỗi khoá chính thành **409 `EDIT_CONFLICT`**; batch D1 tự rollback nên không mất cập nhật. Sau khi sửa: **0 % lỗi 5xx**, xung đột trả 409 đúng hợp đồng (đã thêm vào OpenAPI). Có test hồi quy trong `integration.test.ts` (hai PUT đồng thời).

## 5. Load test theo user flow bằng k6 (22/12/2026)

Mục 2 đo thông lượng tối đa (không có think time). Mục này mô phỏng người dùng thật theo slide B8 tr. 24–29: mỗi user ảo tự đăng ký, đăng nhập, tạo workspace và 5 văn bản ~64 KB, sau đó lặp 70% xem danh sách, 20% mở văn bản, 10% lưu, nghỉ 0,5–1,5 giây giữa hai thao tác. Môi trường như mục 1, tắt rate limiter vì mọi user ảo dùng chung một IP.

**SLO (threshold trong [`k6.js`](../scripts/load/k6.js)):** p95 đọc < 300 ms, p95 lưu < 500 ms, lỗi < 1%. Vượt ngưỡng thì k6 trả exit code 99.

| Kịch bản | User | Request | req/s | p95 danh sách | p95 mở | p95 lưu | Lỗi | SLO |
|---|---|---|---|---|---|---|---|---|
| load | 50 | 2 779 | 49 | 12 ms | 15 ms | 25 ms | 0% | Đạt |
| load | 100 | 5 569 | 99 | 13 ms | 15 ms | 26 ms | 0% | Đạt |
| load | 200 | 10 972 | 197 | 78 ms | 80 ms | 88 ms | 0% | Đạt |
| load | 400 | 15 780 | 281 | 1 230 ms | 1 230 ms | 1 600 ms | 0% | **Vượt** |
| stress | 10 → 800 | 18 915 | 276 | 1 450 ms | 1 490 ms | 2 640 ms | 0% | **Vượt** |
| spike | 10 → 400 trong 3 s | 4 532 | 121 | 1 710 ms | 1 730 ms | 1 940 ms | 0% | **Vượt** |

- **Ngưỡng chịu tải nằm giữa 200 và 400 user.** Từ 200 lên 400 user, throughput chỉ tăng 43% nhưng p95 tăng khoảng 16 lần: hệ thống đã bão hoà ở khoảng 280 req/s.
- **Quá tải thì chậm đi chứ không sập:** không request nào lỗi, kể cả ở 800 user.
- **Spike chậm nhất ở bước vào:** 400 user cùng đăng ký và đăng nhập, mỗi lần băm PBKDF2 100 000 vòng. Đây là suy luận từ số đo `login` 132 req/s ở mục 2, chưa đo riêng.
- **Chưa chạy soak test.**

```bash
./project/scripts/load/run-k6.sh load        # 50 user, ~1 phút
./project/scripts/load/run-k6.sh load 400    # chọn số user
./project/scripts/load/run-k6.sh stress      # hoặc spike, smoke, soak
```

## 6. Hạn chế của phép đo & hướng tiếp

- Đo trên runtime local, cùng máy với load generator, nên số tuyệt đối không phản ánh production (edge, D1 thật, độ trễ mạng). Kết quả chủ yếu dùng để **so sánh tương đối** trước/sau.
- Chưa đo `POST /documents/import` (.docx) và `ai-review` (phụ thuộc LLM bên ngoài).
- Hướng tiếp: chạy lại ma trận trên môi trường staging Cloudflare; cache `outline` theo `content_hash` trong KV; giảm `limit` mặc định của danh sách.

Bằng chứng: `docs/evidence/week15/04-terminal-load-matrix.jpg`, `05-terminal-list-before-after.jpg`, `perf-results.jsonl`, `perf-before-fix.log`.
