# BÁO CÁO TIẾN ĐỘ TUẦN 15 — BẢO ĐẢM CHẤT LƯỢNG & BẢO VỆ DỰ ÁN

**Nhóm 12 · INT3503E_2 · LexIDE** · Bản phát hành `v1.0.0` · Repo: https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12 · Báo cáo đầy đủ: [`FINAL-REPORT.md`](./FINAL-REPORT.md)

## 1. Việc đã làm (kèm bằng chứng)

| Hạng mục theo đề | Kết quả | Bằng chứng |
|---|---|---|
| Automated testing và coverage | Backend 23/23 trên D1 thật (96,6% lines), frontend 9/9, E2E 29/29; 5 lỗi đang mở có test tái hiện | [`TEST-REPORT.md`](./TEST-REPORT.md), ảnh 01, 03 |
| Performance/load test | 6 workload đo thông lượng, cộng k6 load/stress/spike: giữ SLO tới 200 user, vượt ở 400 user, 0% lỗi | [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md), ảnh 04 |
| Một vấn đề hiệu năng và cách sửa | `SELECT *` trên endpoint danh sách: 19 → 497 req/s | `a7134dc`, ảnh 05 |
| Security review | Truy cập trái phép và truy cập chéo đều bị chặn; sửa lỗ hổng R1 (giả mạo XFF để vượt rate limit); bảng rủi ro R2–R8 | [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md), `413b849`, ảnh 02 |
| Lỗi phát hiện khi chạy tải | `PUT` đồng thời gây 500 → sửa thành 409 `EDIT_CONFLICT` | `04bb05d` |
| Lifecycle plan v1 → v2 | 2 route v2 chạy song song v1, kế hoạch deprecation 4 pha, cổng CI phát hiện breaking change | [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md), `25fd0d4`, ảnh 07, `scripts/demo-v2.sh`, `evidence/week15/demo-v2.txt` |
| API docs và quickstart | Hướng dẫn API theo hướng sản phẩm, ví dụ request/response thật, `quickstart.sh`, Redoc HTML | [`API-GUIDE.md`](./API-GUIDE.md), ảnh 06 |
| Setup CI/CD | CI 3 job xanh; CD tự deploy lên Cloudflare (migrate D1, 2 Worker, smoke test); chỉ cần 2 secret | `.github/workflows/`, CD run 49584045063 |
| Final release | CHANGELOG, hướng dẫn cài đặt, tag `v1.0.0` | [`CHANGELOG.md`](../CHANGELOG.md), README |
| Báo cáo cuối kỳ và slide | Tổng kết, bài học, đóng góp, kịch bản demo, câu hỏi dự kiến; 8 slide | `FINAL-REPORT.md` (bản Word: `docs/LexIDE-Week15-Report.docx`), `docs/slides/LexIDE-Week15-Final-v2.pptx` |

## 2. Việc chưa xong

- Không còn việc tồn đọng về triển khai: CI/CD tự deploy `b83f06c`, AI review production trả 200.
- 5 lỗi đang mở (BUG-1 đến BUG-5 trong `TEST-REPORT.md`) chưa sửa; soak test chưa chạy.
- Rủi ro R2–R8 mới dừng ở khuyến nghị; v2 mới có 2 route đọc, Web IDE vẫn dùng v1.
- Chưa có test UI tự động (Playwright).
- Trên GitHub (22/12/2026) còn mở issue #25, #26, #27 và PR #28.

## 3. Vấn đề cần hỗ trợ

- Xin góp ý: đo hiệu năng trên `wrangler dev` local (có ghi rõ giới hạn) đã đủ chưa, hay nhóm cần đo thêm trên production Cloudflare (có rủi ro bị tính phí hoặc bị rate limit)?

## 4. Kế hoạch tiếp theo

Đây là báo cáo cuối kỳ nên không còn kế hoạch tuần tới. Các hạn chế đã biết nằm ở mục 2.
