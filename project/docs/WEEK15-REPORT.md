# BÁO CÁO TIẾN ĐỘ TUẦN 15 — BẢO ĐẢM CHẤT LƯỢNG & BẢO VỆ DỰ ÁN

**Nhóm 12 · INT3503E_2 · LexIDE** · Bản phát hành `v1.0.0` · Repo: https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12 · Báo cáo đầy đủ: [`FINAL-REPORT.md`](./FINAL-REPORT.md)

## 1. Việc đã làm (kèm bằng chứng)

| Hạng mục theo đề | Kết quả | Bằng chứng |
|---|---|---|
| Automated testing và coverage | Backend 64/64 (97,7% lines), frontend 23/23 (85%), E2E 24/24 | [`TEST-REPORT.md`](./TEST-REPORT.md), ảnh 01, 03 |
| Performance/load test | 6 workload, đo p50/p95/p99, throughput, error rate; 0% lỗi 5xx | [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md), ảnh 04 |
| Một vấn đề hiệu năng và cách sửa | `SELECT *` trên endpoint danh sách: 19 → 497 req/s | `a7134dc`, ảnh 05 |
| Security review | 10 kịch bản tấn công đều bị chặn; sửa lỗ hổng R1 (giả mạo XFF để vượt rate limit); bảng rủi ro R2–R7 | [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md), `413b849`, ảnh 02 |
| Lỗi phát hiện khi chạy tải | `PUT` đồng thời gây 500 → sửa thành 409 `EDIT_CONFLICT` | `04bb05d` |
| Lifecycle plan v1 → v2 | Kịch bản tách `content`, kế hoạch deprecation 4 pha, cổng CI phát hiện breaking change | [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md), `25fd0d4`, ảnh 07 |
| API docs và quickstart | Hướng dẫn API theo hướng sản phẩm, ví dụ request/response thật, `quickstart.sh`, Redoc HTML | [`API-GUIDE.md`](./API-GUIDE.md), ảnh 06 |
| Setup CI/CD | CI 3 job xanh; CD tự deploy lên Cloudflare (migrate D1, 2 Worker, smoke test); chỉ cần 2 secret | `.github/workflows/`, CD run 49584045063 |
| Final release | CHANGELOG, hướng dẫn cài đặt, tag `v1.0.0` | [`CHANGELOG.md`](../CHANGELOG.md), README |
| Báo cáo cuối kỳ và slide | Tổng kết, bài học, đóng góp, kịch bản demo, câu hỏi dự kiến; 11 slide | `FINAL-REPORT.md` (bản Word: `docs/LexIDE-Week15-Report.docx`), `docs/slides/LexIDE-Week15.pptx` |

## 2. Việc chưa xong

- AI review trên production còn trả `503`: Gemini từ chối `AI_API_KEY` hiện tại (HTTP 400). Cần set lại secret bằng key hợp lệ. CI/CD đã tự deploy thành công (`8f223ce`).
- Rủi ro R2–R7 mới dừng ở khuyến nghị; v2 mới ở mức kế hoạch, chưa code.
- Chưa có test UI tự động (Playwright).
- Các issue #12, #15, #19, #22 đã có code nhưng vẫn mở trên GitHub.

## 3. Vấn đề cần hỗ trợ

- Xin góp ý: đo hiệu năng trên `wrangler dev` local (có ghi rõ giới hạn) đã đủ chưa, hay nhóm cần đo thêm trên production Cloudflare (có rủi ro bị tính phí hoặc bị rate limit)?

## 4. Kế hoạch sau buổi bảo vệ

| Việc | Người phụ trách |
|---|---|
| Set lại `AI_API_KEY` hợp lệ, xác nhận AI review trả 200 trên production | Bùi Hùng Nam |
| Xử lý R2 (giới hạn kích thước `content`) và R7 (security headers) | Bùi Hải Phương |
| R3 (rút TTL access token, denylist `jti`) | `someRandomEdu` |
| Playwright cho luồng login → sửa văn bản → AI review | Ngô Anh Tú |
| Đóng issue #12, #15, #19, #22 kèm link commit | Nguyễn Sơn |

> Bảng phân công trên là **đề xuất** theo mảng mỗi người đã phụ trách; nhóm cần xác nhận trước khi nộp.
