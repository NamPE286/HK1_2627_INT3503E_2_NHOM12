# Quyết định Kiến trúc (Architecture Decision Records — ADR)

Tài liệu này ghi nhận các quyết định thiết kế trọng yếu khi tái cấu trúc bộ kiểm lỗi văn bản luật 3 tầng (LexIDE) theo Kiến trúc Hướng dịch vụ (SOA).

---

## ADR-01: Phân rã thành 5 service nghiệp vụ + 1 API Gateway (gộp Tầng 0 + Xác minh; gộp Tầng 1 + Tầng 2)

### Bối cảnh
Hệ thống gốc LexIDE chạy toàn bộ pipeline 3 tầng (Tầng 0 tất định, Tầng 1 lọc nhóm Điều bằng Gemini Decisions, Tầng 2 trích xuất JSON bằng Gemini Flash-Lite, bộ kiểm chứng ràng buộc, quản lý văn bản và điều phối) trong cùng một tiến trình client/monolith. Khi tách theo SOA, cần chọn ranh giới dịch vụ sao cho khớp với đặc tính tải (CPU tất định vs I/O gọi LLM), ranh giới dữ liệu và khả năng chịu lỗi, tránh phân mảnh quá mức (nanoservices).

### Quyết định
Chốt kiến trúc gồm 1 Gateway (`:8080`) và 5 service nghiệp vụ:
1. `identity-service` (`:8081`): sở hữu người dùng, khóa RS256/JWKS, refresh token và workspace/RBAC (`identity_db`).
2. `library-service` (`:8082`): sở hữu kho văn bản luật nền, dự thảo, phiên bản văn bản, nhập `.txt/.docx` và tách cấu trúc Chương/Điều/Khoản (`library_db`).
3. `rule-engine-service` (`:8083`): **gộp Tầng 0 tất định và Bộ kiểm chứng ràng buộc (`constraint-verifier.ts`)**, không lưu trạng thái nghiệp vụ, chỉ cache corpus workspace trên Redis.
4. `ai-inference-service` (`:8084`): **gộp Tầng 1 (Decisions) và Tầng 2 (Extraction)**, quản lý quota token theo workspace (`ai_db`), cache Redis theo `(document_id, version, group_hash)`, retry/timeout và circuit breaker.
5. `analysis-orchestrator` (`:8085`): sở hữu vòng đời lượt lint (`analysis_db`), API công khai `/api/v1/lint`, khử trùng theo ngữ nghĩa, chấm điểm và đẩy kết quả thời gian thực qua SSE.

### Hệ quả
- **Tích cực**:
  - `rule-engine-service` thuần tính toán CPU, tốc độ < 300 ms, có thể nhân bản ngang (scale-out) độc lập và không bị ảnh hưởng khi API AI chậm hoặc lỗi. Tầng 0 và Bộ kiểm chứng cùng dùng bộ phân tích cấu trúc, khoảng ngưỡng và khung phạt nên gộp chung giúp không nhân bản logic toán học và đảm bảo tính nhất quán.
  - `ai-inference-service` cô lập toàn bộ rủi ro gọi mạng ngoài (Gemini API), dùng chung ngữ cảnh nhóm Điều, bộ đếm token, circuit breaker và cache giữa Tầng 1 và Tầng 2 — nếu tách Tầng 1 và Tầng 2 thành 2 service riêng sẽ tốn thêm một chặng tuần tự hóa toàn văn bản và làm phức tạp quản trị quota/cache.
  - Chỉ `gateway` mở cổng ra ngoài; `rule-engine` và `ai-inference` chỉ giao tiếp qua mạng nội bộ (`/internal/v1` và RabbitMQ).
- **Đánh đổi**: Khi thay đổi cấu trúc gói tin giữa `ai-inference` và `rule-engine` cần cập nhật đồng bộ hợp đồng `asyncapi.yaml` và `contracts/types.ts`.

---

## ADR-02: Kết hợp gọi đồng bộ (Sync HTTP) cho Tầng 0 và bất đồng bộ (Async RabbitMQ + SSE) cho Tầng 1/2 + Xác minh

### Bối cảnh
Người soạn thảo văn bản pháp luật cần phản hồi tức thì cho các lỗi cú pháp/ngưỡng/dẫn chiếu (Tầng 0 < 300 ms), trong khi phân tích AI Tầng 1 + Tầng 2 và kiểm chứng có thể mất 2–15 giây tùy độ dài văn bản và độ trễ của nhà cung cấp AI. Nếu chạy toàn bộ đồng bộ trong một HTTP request sẽ gây treo kết nối, quá tải worker và timeout ở gateway.

### Quyết định
Áp dụng mô hình **Sync-First, Async-Enrich**:
- `POST /api/v1/lint`: `analysis-orchestrator` gọi đồng bộ `POST /internal/v1/lint/static` tới `rule-engine-service` (timeout ngắn), lưu run ở trạng thái `STATIC_DONE`, ghi outbox `analysis.requested`, và trả ngay `201 Created` kèm `run_id` + toàn bộ lỗi Tầng 0.
- Chuỗi AI (`analysis.requested` → `ai-inference-service` → `ai.findings_proposed` → `rule-engine-service` → `analysis.verified` → `analysis-orchestrator`) chạy bất đồng bộ qua RabbitMQ topic exchange `lexide.events`.
- Client mở kênh SSE `GET /api/v1/lint/runs/{run_id}/events` để nhận cập nhật tăng dần (`ai_running`, `ai_verified`, `completed` hoặc `degraded`) mà không cần polling liên tục.

### Hệ quả
- **Tích cực**: Độ trễ cảm nhận của người dùng giữ ở mức dưới 300 ms cho văn bản 50 Điều; hệ thống chịu tải bùng nổ nhờ hàng đợi RabbitMQ có cơ chế prefetch và DLQ.
- **Đánh đổi**: Giao diện client phải xử lý kết quả hai pha (Tầng 0 trả về trước, AI bổ sung qua SSE sau) và quản lý trạng thái vòng đời run.

---

## ADR-03: Kết hợp Orchestration (Điều phối) và Choreography (Biên đạo sự kiện)

### Bối cảnh
Quá trình lint vừa cần một điểm duy nhất chịu trách nhiệm cho vòng đời lượt chạy, hợp nhất điểm số và báo cáo cho client, vừa cần các dịch vụ lõi (`ai-inference`, `rule-engine`, `library`) giảm ghép nối trực tiếp.

### Quyết định
- **Orchestration tại `analysis-orchestrator`**: làm chủ máy trạng thái `STATIC_DONE → AI_RUNNING → COMPLETED | DEGRADED | FAILED`, gọi đồng bộ Tầng 0, tổng hợp kết quả cuối cùng, khử trùng theo ngữ nghĩa, tính điểm chất lượng và phát SSE.
- **Choreography trên nhánh bất đồng bộ và đồng bộ dữ liệu**:
  - `library-service` chỉ phát `document.created|updated|deleted`; `rule-engine-service` tự lắng nghe để làm mới cache corpus Redis mà `library-service` không cần biết sự tồn tại của `rule-engine`.
  - `ai-inference-service` chỉ phát `ai.findings_proposed`; `rule-engine-service` tự nhận để kiểm chứng và phát `analysis.verified`, tách biệt bước đề xuất AI (không tin cậy mặc định) với bước kiểm chứng tất định.

### Hệ quả
- **Tích cực**: Dễ mở rộng thêm consumer mới (ví dụ dịch vụ thống kê hoặc kiểm toán) bằng cách gắn queue vào exchange `lexide.events` mà không sửa producer; đồng thời client vẫn chỉ làm việc với một hợp đồng nhất quán ở `analysis-orchestrator`.
- **Đánh đổi**: Truy vết luồng đa chặng đòi hỏi truyền xuyên suốt `correlation_id` qua HTTP header, bảng outbox, thuộc tính sự kiện RabbitMQ và log JSON.

---

## ADR-04: Chế độ lùi (Graceful Degradation) khi AI gặp sự cố

### Bối cảnh
Dịch vụ AI phụ thuộc API bên ngoài (Gemini), giới hạn quota token theo workspace, hoặc có thể sập cục bộ. Theo nguyên tắc SOA, lỗi ở thành phần tăng cường (AI) không được làm tê liệt dịch vụ cốt lõi (kiểm lỗi luật Tầng 0).

### Quyết định
- `ai-inference-service` bao bọc lệnh gọi Gemini bằng: timeout cứng, retry có exponential backoff (tối đa số lần cấu hình), **Circuit Breaker** (chuyển sang `OPEN` sau `N` lỗi liên tiếp và thử lại `HALF_OPEN` sau `T` giây), và kiểm tra quota token trong `ai_db`.
- Khi mạch mở (`CIRCUIT_OPEN`), hết quota (`QUOTA_EXCEEDED`), timeout hoặc lỗi không phục hồi, `ai-inference-service` phát sự kiện `ai.unavailable` kèm `reason_code`, `message` và `circuit_state`.
- `analysis-orchestrator` nhận `ai.unavailable`, chuyển trạng thái run sang `DEGRADED`, **giữ nguyên 100% chẩn đoán và điểm số Tầng 0**, gắn `ai_status: UNAVAILABLE` + `ai_degraded_reason`, và đẩy sự kiện `degraded` lên SSE.

### Hệ quả
- **Tích cực**: Người dùng vẫn kiểm lỗi được dự thảo liên tục ngay cả khi mất mạng tới Gemini hoặc `ai-inference-service` ngừng hoạt động (kèm fallback timeout ở orchestrator nếu cần); UI hiển thị rõ trạng thái `DEGRADED` thay vì im lặng hay báo lỗi 500.
- **Đánh đổi**: Khi AI phục hồi (mạch đóng lại `CLOSED`), các run cũ đã ở trạng thái `DEGRADED` giữ nguyên lịch sử bất biến; người dùng tạo lượt lint mới để lấy kết quả AI.

---

## ADR-05: Quyền sở hữu dữ liệu (Database-per-Service) và Nhất quán cuối cùng (Outbox / Inbox)

### Bối cảnh
Chia sẻ chung một cơ sở dữ liệu giữa nhiều service tạo ra ghép nối ẩn ở tầng schema và vi phạm tính tự trị của SOA.

### Quyết định
- Mỗi service có trạng thái sở hữu độc quyền một database PostgreSQL riêng: `identity_db`, `library_db`, `ai_db`, `analysis_db`. Không service nào truy vấn trực tiếp bảng của service khác.
- `rule-engine-service` không giữ DB nghiệp vụ, chỉ lưu bản sao đọc (read cache) của corpus workspace trong Redis, làm mới qua sự kiện `document.created|updated|deleted` (và tự gọi fallback `/internal/v1/workspaces/{id}/corpus` khi cache miss).
- Mọi sự kiện quan trọng được ghi trong cùng transaction với dữ liệu nghiệp vụ vào bảng `outbox_events`, tiến trình relay nền đọc và gửi lên RabbitMQ (at-least-once). Phía consumer lưu `event_id` (UUIDv7) đã xử lý vào bảng `inbox_events` (hoặc tập khóa Redis có TTL đối với `rule-engine`) để khử trùng lặp, bảo đảm xử lý hiệu quả như chính xác một lần (effectively-once).

### Hệ quả
- **Tích cực**: Tách biệt hoàn toàn schema, triển khai và sao lưu độc lập từng service; không bao giờ xảy ra tình trạng đã lưu DB nhưng mất sự kiện RabbitMQ khi tiến trình sập đột ngột.
- **Đánh đổi**: Dữ liệu cache corpus ở `rule-engine` nhất quán cuối cùng (eventual consistency, độ trễ thường vài chục ms sau khi lưu tài liệu).

---

## ADR-06: Idempotency ở hai tầng (HTTP Request và Đơn vị công việc AI)

### Bối cảnh
Mạng không ổn định khiến client có thể gửi lặp `POST /api/v1/lint`. Đồng thời, khi người soạn chỉ sửa 1 Điều trong văn bản 50 Điều và chạy lint lại, việc gọi lại Gemini cho 49 Điều không đổi gây lãng phí chi phí token và tăng độ trễ.

### Quyết định
1. **Idempotency tầng API (`POST /api/v1/lint`)**: hỗ trợ header `Idempotency-Key` lưu trong `analysis_db` (kèm hash payload và TTL 24 giờ). Gửi lại cùng key + cùng payload trả lại chính `LintRun` cũ (`run_id` giữ nguyên, không phát thêm `analysis.requested`); gửi cùng key nhưng khác payload trả `409 Conflict` theo RFC 9457.
2. **Idempotency và Cache tầng đơn vị công việc AI**: mỗi nhóm ≤ 4 Điều được định danh bằng khóa `(document_id, version, group_hash)` và `group_hash` chuẩn hóa (SHA-256 trên nội dung nhóm + model + prompt_version) lưu trong Redis. **Lưu cache cho cả nhóm bị Tầng 1 lọc là sạch** (`clean: true`) lẫn nhóm có kết quả Tầng 2.

### Hệ quả
- **Tích cực**: Chống tạo run trùng khi retry mạng; lượt lint sau khi sửa cục bộ 1 Điều tái sử dụng ngay kết quả của các nhóm sạch và nhóm không đổi (cache hit), giảm mạnh chi phí gọi LLM và thời gian hoàn tất.
- **Đánh đổi**: Khi nâng cấp `prompt_version` hoặc đổi model AI, khóa cache đổi theo nên tự động vô hiệu hóa cache cũ mà không cần xóa thủ công.

---

## ADR-07: Chạy toàn bộ 6 service trên Cloudflare Workers + Wrangler (thay vì Docker Compose)

### Bối cảnh
Đề bài gốc đề xuất hạ tầng Docker Compose + PostgreSQL + RabbitMQ + Redis. Sau đó người dùng chốt yêu cầu bổ sung: **không chạy trên Docker, chạy toàn bộ trên Wrangler**.

### Quyết định
Giữ nguyên 100% ranh giới 6 service, hợp đồng OpenAPI/AsyncAPI, máy trạng thái, cơ chế outbox/inbox, cache, quota, circuit breaker và luồng lint 3 tầng; ánh xạ hạ tầng sang bộ nguyên thủy Cloudflare chạy trực tiếp qua **Wrangler multi-worker (`wrangler dev -c ...`)**:
- **6 Cloudflare Workers độc lập** (`gateway`, `identity-service`, `library-service`, `rule-engine-service`, `ai-inference-service`, `analysis-orchestrator`), mỗi service có `wrangler.jsonc`, `package.json`, migration riêng và bản sao mã nguồn tự chứa.
- **Chỉ `gateway` lắng nghe cổng HTTP `:8080`**: gọi `identity-service`, `library-service`, `analysis-orchestrator` qua **Service Bindings**; `rule-engine-service` và `ai-inference-service` không có cổng công khai.
- **Database-per-Service trên Cloudflare D1**: 4 database cô lập `identity_db`, `library_db`, `ai_db`, `analysis_db`.
- **Cache & JWKS trên Cloudflare KV**: `GATEWAY_KV` (JWKS cache + rate limit), `IDENTITY_KV` (lưu cặp khóa RS256 bền vững), `CORPUS_CACHE` (corpus workspace tại `rule-engine-service`), `AI_CACHE` (cache nhóm Điều sạch và nhóm nghi tại `ai-inference-service`).
- **Event Bus trên Cloudflare Queues + DLQ**: `workspace-events`, `document-events`, `analysis-requested`, `ai-findings-proposed`, `analysis-results`, `analysis-completed` kèm các hàng đợi `<queue>-dlq`.

### Hệ quả
- **Tích cực**: Khởi chạy toàn bộ 6 service + 4 DB + 4 KV + 6 Queues chỉ với một lệnh `wrangler dev` (không cần Docker daemon), giữ nguyên tuyệt đối ranh giới mạng nội bộ, và sẵn sàng triển khai lên Cloudflare Workers.
- **Đánh đổi**: Khác với RabbitMQ topic exchange, mỗi Cloudflare Queue gắn một consumer Worker nên các kênh sự kiện được ánh xạ tường minh sang từng hàng đợi có hướng; chi tiết sai khác được liệt kê rõ trong báo cáo cuối giai đoạn.

