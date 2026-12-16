# Quyết định Kiến trúc (Architecture Decision Records — ADRs)

Tài liệu này ghi nhận các quyết định kiến trúc cốt lõi của **LexIDE** phù hợp với hiện trạng triển khai trên Cloudflare Workers và các quy chuẩn tại [`project/ai-rules/`](../ai-rules/README.md).

---

## ADR-01: Kiến trúc 2 Workers & Modular Monolith MVC

- **Bối cảnh:** Việc tách backend thành nhiều Cloudflare Workers kèm Service Bindings và Queues làm tăng độ phức tạp vận hành, thứ tự triển khai và chi phí phụ thuộc vượt quá phạm vi một dự án MVP môn SOA.
- **Quyết định:**
  - Triển khai đúng **2 Cloudflare Workers**:
    1. **`lexide-backend`** (`project/backend/`): Modular Monolith gom toàn bộ module nghiệp vụ (`system`, `auth`, `workspaces`, `documents`, và `ai-review` cho MVP) theo kiến trúc **MVC nghiêm ngặt** (`project/ai-rules/06-backend-architecture.md`):
       `routes/ → middlewares/ + validators/ → controllers/ → models/ + lib/ → views/`.
    2. **`lexide-frontend`** (`project/frontend/`): SvelteKit 2 + Svelte 5 + CodeMirror 6 phục vụ qua Cloudflare Workers Static Assets và tệp cấu hình runtime `/config.json`.
  - **Ranh giới MVC bắt buộc** (kiểm tra tự động bởi `tests/mvc-layers.test.ts`): chỉ `src/models/` được truy vấn SQL (`.prepare()`/`.batch()`); `models/` và `lib/` không import `hono` hay `views/`; `views/` chỉ serialize DTO và lọc bỏ trường nhạy cảm.
  - Không dùng `services/*` microservice, không Service Bindings, không `/internal/v1/*`, không Cloudflare Queues.
- **Hệ quả:** Triển khai gọn chỉ với 2 script (`deploy-backend.sh`, `deploy-frontend.sh`), không tốn độ trễ gọi mạng nội bộ giữa các module, một cơ sở dữ liệu D1 thống nhất (`lexide-backend-db`), vẫn giữ rõ ranh giới dịch vụ logic theo chuẩn SOA.

---

## ADR-02: Xác thực Stateless RS256 JWT + JWKS, Refresh Rotation & Cô lập Workspace

- **Bối cảnh:** Hệ thống cần xác thực stateless chuẩn SOA, chống lộ/tái sử dụng phiên dài hạn và cô lập tuyệt đối dữ liệu giữa các Workspace.
- **Quyết định:**
  - Lưu cặp khóa bất đối xứng RS256 trong `KV`, công bố khóa công khai tại `/.well-known/jwks.json` và xác thực Bearer JWT qua thư viện `jose` (access token TTL mặc định 3600s).
  - Mật khẩu người dùng băm bằng PBKDF2 kèm salt ngẫu nhiên; `refresh_token` (opaque, TTL 7 ngày) chỉ lưu SHA-256 hash trong D1, xoay vòng sau mỗi lần làm mới và thu hồi toàn bộ `family_id` nếu phát hiện dùng lại token đã thu hồi.
  - Tài nguyên văn bản bắt buộc có header `X-Workspace-Id` (UUID hợp lệ) và được kiểm tra tư cách thành viên (`OWNER | EDITOR | VIEWER`) tại middleware `requireWorkspaceAccess`.
- **Hệ quả:** Xác thực nhanh ở biên không cần tra cứu phiên cho mỗi request, bảo vệ tốt vòng đời token và cô lập dữ liệu rõ ràng theo từng Workspace.

---

## ADR-03: Runtime Thuần Cloudflare Workers + 1 D1 + 1 KV (Không Docker)

- **Bối cảnh:** Nhóm cần môi trường chạy cục bộ và triển khai đám mây đồng nhất, nhẹ, không yêu cầu Docker hay máy chủ riêng.
- **Quyết định:**
  - Toàn bộ backend dùng chung một tệp cấu hình `project/backend/wrangler.jsonc` với 1 Cloudflare D1 (`DB` = `lexide-backend-db`), 1 KV (`KV`) và Cloudflare `RATE_LIMITER` (300 req/60s/IP).
  - Migration quản lý tuần tự tại `project/backend/migrations/NNNN_*.sql` (chỉ thêm mới, không sửa migration đã apply).
  - Cả chạy cục bộ (`wrangler dev`) lẫn production đều dùng chung bộ binding này.
- **Hệ quả:** Cài đặt nhanh trong vài phút, không phụ thuộc Docker, kiểm thử local sát với môi trường thật trên Cloudflare.

---

## ADR-04: Contract-First OpenAPI 3.1, Validation 2 Lớp & Chuẩn lỗi RFC 9457

- **Bối cảnh:** Trong SOA, hợp đồng dịch vụ cần rõ ràng, đồng bộ với mã nguồn và trả lỗi nhất quán để client và công cụ kiểm thử tự động dễ xử lý.
- **Quyết định:**
  - [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml) (OpenAPI 3.1) là **nguồn sự thật duy nhất** cho toàn bộ đường dẫn, tham số, schema và mã lỗi API; tài liệu `SRS.md` chỉ mô tả nghiệp vụ.
  - Áp dụng **cơ chế validation 2 lớp**:
    1. *Thiết kế & kiểm thử hợp đồng:* Lint spec bằng `@redocly/cli` và kiểm chứng response thực tế đối chiếu schema bằng AJV (`tests/contract.test.ts`).
    2. *Runtime ở biên API:* Validate params/query/JSON body bằng Zod (`@hono/zod-validator`) trong `src/validators/`, định dạng lỗi qua `zodErrorHook`.
  - Áp dụng chuẩn SOA xuyên suốt: mọi lỗi 4xx/5xx trả `application/problem+json` theo **RFC 9457** kèm `X-Correlation-Id`; hỗ trợ `Idempotency-Key` cho thao tác tạo quan trọng (`POST /api/v1/auth/register`, `POST /api/v1/documents`); phân trang cursor (`limit` 1–100, `cursor`, `next_cursor`, `has_more`).
- **Hệ quả:** Giảm tối đa lệch pha giữa tài liệu API và backend, dễ kiểm thử tự động qua `bun test` và Postman/Newman.

---

## ADR-05: Tích hợp AI Đơn Giản — 1 Lời Gọi Đồng Bộ cho MVP

- **Bối cảnh:** Các pipeline AI nhiều tầng (Queue + Worker riêng + RAG + đa nhà cung cấp LLM + lưu nhiều bảng phân tích) quá nặng cho phạm vi MVP môn học và dễ gây lỗi khi demo.
- **Quyết định:**
  - Tính năng rà soát dự thảo bằng AI được thiết kế **tối giản và stateless**: backend thực hiện **đúng 1 lời gọi HTTP đồng bộ** tới 1 endpoint LLM bên ngoài (cấu hình qua biến môi trường secret, timeout cứng ~15 giây, giới hạn nội dung ≤ 30.000 ký tự) và trả kết quả có cấu trúc (`summary` + `issues[]`) trực tiếp cho client.
  - Không dùng Cloudflare Queues, không lưu lịch sử phân tích nhiều bảng, không RAG/embedding, không điều phối đa nhà cung cấp.
  - Khi dịch vụ AI lỗi, hết thời gian chờ hoặc chưa cấu hình khóa API, backend trả `503 Service Unavailable` theo chuẩn RFC 9457, cô lập hoàn toàn sự cố khỏi các nghiệp vụ soạn thảo và quản lý văn bản.
- **Hệ quả:** Dễ cài đặt, dễ kiểm thử bằng mock trong unit/contract test, đáp ứng trọn vẹn giá trị nghiệp vụ MVP mà không phát sinh gánh nặng hạ tầng.

---

## ADR-06: URI Major Versioning + Cổng Breaking-Change Tự Động

- **Bối cảnh:** API có consumer là Web IDE và các client tích hợp (Postman/Newman, Yaak). Đổi hợp đồng mà không báo trước sẽ làm hỏng consumer.
- **Quyết định:** Chỉ ghi major trên URL (`/api/v1`), dùng SemVer trong `info.version` của OpenAPI và trên git tag; mọi response trả header `X-API-Version` với đúng SemVer đó để client biết chính xác bản đang chạy. Mọi breaking change bắt buộc tạo `/api/v2` chạy song song với v1, kèm header `Deprecation`/`Sunset` trong ít nhất 180 ngày. CI chạy `backend/scripts/contract-diff.ts` so với `main` và chặn PR có breaking change.
- **Hệ quả:** Consumer không bị hỏng bất ngờ, nhưng phải bảo trì hai bản song song trong giai đoạn migrate. Chi tiết xem [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md).
