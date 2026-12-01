# Hạn chế hiện tại và hướng phát triển (Limitations)

Tài liệu này liệt kê trung thực các giới hạn kỹ thuật còn tồn tại của hệ thống `LexIDE SOA Linter` (`project/`) để người đánh giá và nhóm phát triển nắm rõ phạm vi bảo đảm.

## 1. Giới hạn của pipeline AI & kiểm chứng ràng buộc

1. **Cổng nguyên văn (`findVerbatimSpan`) chỉ bảo đảm trích dẫn có thật, không bảo đảm hiểu đúng ngữ nghĩa**:
   - Một phát hiện từ Tầng 2 (`gemini-3.5-flash-lite`) vượt qua cổng nguyên văn nghĩa là chuỗi `quote` thực sự xuất hiện trong văn bản dự thảo. Tuy nhiên, mô hình vẫn có thể diễn giải sai chủ thể hoặc ngoại lệ đi kèm nếu câu văn dài hoặc có nhiều mệnh đề phụ thuộc.
   - Do đó các phát hiện ngữ nghĩa thuần (`PROCEDURAL_GAP`, `UNBOUNDED_CRITERIA`, `BOOLEAN_LOGIC`, `TIER_COLLAPSE`) không có phản ví dụ số học rõ ràng được gắn nhãn **`UNVERIFIABLE`** thay vì `PROVED`, để người soạn thảo chủ động rà soát.
2. **Chưa mô hình hóa đầy đủ phạm vi toán tử logic `"và / hoặc"` (Boolean Scope)**:
   - Quy phạm luật Việt Nam thường kết hợp nhiều điều kiện lồng nhau (`"A và B hoặc C"`, `"một trong các hành vi sau"`). Bộ kiểm chứng hiện tại chỉ kiểm chứng chính xác các ràng buộc số học (khoảng ngưỡng, khung tiền phạt/hình phạt tù) và xung đột Cấm/Cho phép cơ bản; chưa biên dịch biểu thức mệnh đề phức hợp thành cây cú pháp logic hình thức đầy đủ.
3. **Phân tách ngữ cảnh liên Điều bằng Jaccard + lớp chủ thể (`subjectClass`) còn tính heuristic**:
   - Bản vá Tầng 0 đã giải quyết tốt khoảng trống xuyên Điều cùng chủ đề và tránh báo sai giữa các lớp phương tiện phổ biến (`ô tô` vs `xe máy`, `tàu thủy`, `xe đạp`) hoặc cọc mốc đê TT 01/2009. Tuy nhiên, nếu hai Điều dùng từ đồng nghĩa khác hẳn mặt chữ (Jaccard < 0.3) hoặc có các nhóm chủ thể đặc thù ngoài danh mục nhận diện sẵn (ví dụ ngân hàng thương mại vs tổ chức tín dụng phi ngân hàng), hệ thống cần dựa vào Tầng 2 AI trích xuất cùng `domain_key` để bổ trợ.
4. **Ngưỡng số học bằng chữ tiếng Việt**:
   - Bộ trích xuất Tầng 0 ưu tiên định dạng chữ số (`từ 5 km/h đến 10 km/h`, `từ 6 triệu đồng đến 4 triệu đồng`); các ngưỡng viết hoàn toàn bằng chữ (ví dụ *"từ năm đến mười ki-lô-mét trên giờ"*) hiện phụ thuộc vào Tầng 2 AI.

## 2. Giới hạn về hạ tầng Wrangler / Cloudflare Workers

5. **Outbox relay nền trong Workers không có daemon polling độc lập khi chạy local**:
   - Mỗi service ghi `outbox_events` trong cùng D1 batch transaction rồi gửi Queue qua `ctx.waitUntil(...)`. Nếu bản thân Queue broker gặp lỗi tạm thời tại thời điểm đó, bản ghi outbox chưa có `published_at` vẫn nằm an toàn trong D1, nhưng cần một Cron Trigger (`scheduled()` handler) định kỳ quét lại `WHERE published_at IS NULL` để tự động gửi bù trong môi trường production.
6. **SSE trên Cloudflare Workers dùng vòng lặp thăm dò D1 (`250 ms`)**:
   - Vì HTTP `fetch()` và Queue `queue()` chạy ở các isolate tách biệt trong Workers, endpoint `GET /api/v1/lint/runs/{runId}/events` đọc trạng thái từ `analysis_db` mỗi `250 ms` thay vì pub/sub trong bộ nhớ. Với lưu lượng lớn, nên nâng cấp lên **Durable Objects** cho mỗi `run_id` để đẩy SSE theo cơ chế push thực sự với 0 truy vấn polling.
7. **Khác biệt giữa Cloudflare Queues và RabbitMQ Topic Exchange**:
   - Do yêu cầu chạy hoàn toàn trên Wrangler (không Docker), hệ thống dùng 6 hàng đợi Cloudflare Queues có hướng kèm DLQ thay vì một RabbitMQ topic exchange đơn nhất có wildcard binding (`document.*`). Nếu trong tương lai cần thêm nhiều consumer độc lập cùng nhận một loại sự kiện (fan-out 1-to-N), cần bổ sung router Worker hoặc nhân bản producer gửi tới từng queue tiêu thụ.
8. **Rate limiting bằng KV có tính nhất quán cuối cùng (eventual consistency)**:
   - Bộ đếm giới hạn tần suất trên `GATEWAY_KV` đủ chính xác cho môi trường đơn vùng / local Wrangler, nhưng trên mạng edge toàn cầu có thể cho phép vượt ngưỡng nhẹ trong cửa sổ đồng bộ giữa các PoP; môi trường production quy mô lớn nên chuyển sang Cloudflare Rate Limiting Rules hoặc Durable Objects.
