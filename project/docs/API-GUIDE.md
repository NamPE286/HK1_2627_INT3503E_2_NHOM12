# LexIDE API — API as a Product & Quickstart

| | |
|---|---|
| **Base URL (production)** | `https://lexide-backend.nampe.workers.dev` |
| **Base URL (local)** | `http://localhost:8080` (`cd project && npm run dev:seed`) |
| **Hợp đồng** | [`backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml) (OpenAPI 3.1) · bản HTML tra cứu offline: [`docs/api/index.html`](./api/index.html) (`bun run contracts:docs`) |
| **Bộ request mẫu** | Postman [`postman/`](../postman/) (29 request, có folder `04c. v2`) · Yaak [`yaak/`](../yaak/) |
| **Phiên bản** | `v1` (`info.version` 1.0.0, trả về trong header `X-API-Version` của mọi response) · chính sách thay đổi: [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md) |

## 1. Giá trị cho API consumer

**Consumer mục tiêu:** (1) Web IDE của LexIDE, là consumer đầu tiên; (2) công cụ nội bộ của các vụ pháp chế như cổng góp ý dự thảo và hệ thống quản lý văn bản; (3) nhà phát triển tích hợp chức năng rà soát văn bản vào quy trình riêng.

| Use case | Endpoint chính | Giá trị |
|---|---|---|
| Lưu dự thảo và tự động đánh phiên bản | `POST /documents`, `PUT /documents/{id}`, `GET …/versions` | Mỗi lần sửa tạo version mới có `content_hash`, không mất lịch sử, không ghi đè lẫn nhau (`409 EDIT_CONFLICT`) |
| Tách cấu trúc Chương → Điều → Khoản → Điểm | `GET …/outline`, `POST /documents/import` (`.txt`/`.docx`) | Consumer nhận sẵn cây cấu trúc kèm số dòng, không phải tự viết parser cho văn bản luật |
| Rà soát dự thảo bằng AI | `POST …/ai-review` | Một lời gọi trả về danh sách vấn đề kèm vị trí dòng, có thể đối chiếu với văn bản tham chiếu |
| Làm việc nhóm có phân quyền | `/workspaces`, `/workspaces/{id}/members` | OWNER/EDITOR/VIEWER, dữ liệu cô lập theo workspace |

**Chỉ số thành công đề xuất:**

| Nhóm | Chỉ số | Cách đo |
|---|---|---|
| Adoption | Time-to-first-call < 10 phút (đăng ký → tạo dự thảo đầu tiên) | Chạy `scripts/quickstart.sh`: cả luồng 12 request hoàn tất trong 0,18 giây trên máy local |
| Adoption | Số workspace hoạt động hằng tuần, số dự thảo hoặc phiên bản tạo mới | Log `request completed` theo `workspace_id` |
| Chất lượng | Tỷ lệ 5xx < 0,1%; p95 đọc văn bản < 300 ms | Workers Analytics (mốc local: p95 124 ms ở 50 VU, 0% lỗi) |
| DX | 100% lỗi theo RFC 9457 và có `X-Correlation-Id`; 0 breaking change ngoài lịch | Newman audit, `contract-diff.ts` trong CI |

## 2. Quickstart (5 phút)

```bash
cd project && npm run dev:seed             # backend :8080 + frontend :8788, seed 3 tài khoản demo
scripts/quickstart.sh                      # chạy toàn bộ workflow bên dưới bằng curl + jq
scripts/quickstart.sh https://lexide-backend.nampe.workers.dev   # hoặc chạy trên production
```

Tài khoản demo có sẵn sau khi seed: `demo@lexide.vn` (OWNER), `editor@lexide.vn` (EDITOR), `viewer@lexide.vn` (VIEWER), mật khẩu `Password123!`. Đây chỉ là tài khoản dữ liệu mẫu local.

## 3. Xác thực

1. `POST /api/v1/auth/register` để đăng ký. Nên gửi kèm `Idempotency-Key: <uuid>` để retry an toàn: gửi lại cùng payload sẽ nhận lại `201` đã cache, khác payload sẽ nhận `409`.
2. `POST /api/v1/auth/login` trả `access_token` (JWT RS256, hạn 3600 giây) và `refresh_token` (opaque, hạn 7 ngày).
3. Mọi request `/api/v1/**` gửi `Authorization: Bearer <access_token>`. Request liên quan tới văn bản gửi thêm `X-Workspace-Id: <uuid>`.
4. Khi access token hết hạn, gọi `POST /api/v1/auth/refresh` với `{refresh_token}` để nhận **cặp token mới**; token cũ bị thu hồi ngay. Nếu một refresh token đã dùng rồi bị dùng lại, toàn bộ family token bị thu hồi (phát hiện token bị đánh cắp).
5. Server khác có thể tự xác minh JWT bằng public key tại `GET /.well-known/jwks.json` mà không cần gọi lại LexIDE.

| Vai trò trong workspace | Đọc văn bản | Tạo/sửa/xoá/nhập văn bản, AI review | Thêm thành viên, xoá workspace |
|---|---|---|---|
| OWNER | ✓ | ✓ | ✓ |
| EDITOR | ✓ | ✓ | ✗ `403` |
| VIEWER | ✓ | ✗ `403` | ✗ `403` |

## 4. Workflow tích hợp: request/response thật

Kết quả dưới đây lấy từ lần chạy `scripts/quickstart.sh` trên `wrangler dev` ngày 15/12/2026; jq chỉ rút gọn các field hiển thị. Ảnh Terminal tương ứng: `evidence/week15/06-terminal-quickstart.jpg`.

```http
POST /api/v1/auth/login
{"email":"dev9261@example.com","password":"Password123!"}
→ 200 {"token_type":"Bearer","expires_in":3600,"access_token":"eyJhbGciOiJSUzI1NiIsInR5…","refresh_token":"ReA-WFo8D3O4…"}

GET /api/v1/auth/me            (chưa gửi token)
→ 401 application/problem+json
{"status":401,"code":"UNAUTHORIZED","title":"Unauthorized","correlation_id":"4a2c8534-b8df-4614-9052-b841c37bfe63"}

POST /api/v1/workspaces        Authorization: Bearer …
{"name":"Quickstart WS"}
→ 201 {"id":"4246f358-b226-4653-b776-5c8cc2990931","name":"Quickstart WS","role":"OWNER"}

POST /api/v1/documents         Authorization + X-Workspace-Id
{"title":"Dự thảo Luật mẫu","kind":"DRAFT","content":"Chương I\nĐiều 1. Phạm vi\n1. Luật này quy định...\nĐiều 2. Đối tượng"}
→ 201 {"id":"01a279e7-2e15-706f-9044-9b363f8b238e","kind":"DRAFT","version":1,"article_count":2,"clause_count":1, …}

PUT /api/v1/documents/{id}     {"content":"…\nĐiều 3. Hiệu lực"}
→ 200 {"version":2,"article_count":3, …}         # nếu hai người lưu cùng lúc: một bên nhận 409 EDIT_CONFLICT → tải lại rồi lưu lại

GET /api/v1/documents?kind=DRAFT&limit=5
→ 200 {"items":[{"id":"01a279e7-…","title":"Dự thảo Luật mẫu","version":2}],"pagination":{"limit":5,"next_cursor":null,"has_more":false}}

GET /api/v1/documents/{id}/outline
→ 200 {"outline":[{"kind":"CHAPTER","number":"I","start_line":1,"end_line":5,"children":[{"kind":"ARTICLE","number":"1",…},…]}]}

GET /api/v1/documents/{id}/versions
→ 200 {"items":[{"version":2,"content_hash":"dadfd1cdda2f…"},{"version":1,"content_hash":"5d0665ffd8b9…"}]}

POST /api/v1/auth/refresh      {"refresh_token":"ReA-WFo8D3O4…"}
→ 200 {"token_type":"Bearer","access_token":"…","refresh_token":"<token mới>"}
```

Rà soát AI (cần cấu hình `AI_API_*`; nếu chưa cấu hình, API trả `503` mà không ảnh hưởng các endpoint khác):

```http
POST /api/v1/documents/{id}/ai-review
{"instruction":"Kiểm tra mâu thuẫn mức phạt tiền","reference_document_id":"<uuid văn bản CORPUS>"}
```

## 5. Xử lý lỗi, giới hạn và quy ước cho client

- **Mọi lỗi** đều là `application/problem+json` (RFC 9457) gồm `type`, `title`, `status`, `code`, `detail`, `correlation_id`. Client nên rẽ nhánh theo `code`; khi báo lỗi, gửi kèm `correlation_id`.
- **Phiên bản đang phục vụ:** mọi response (kể cả lỗi và CORS preflight) có header `X-API-Version: <MAJOR.MINOR.PATCH>`, luôn trùng `info.version` của OpenAPI. URL chỉ cho biết major (`/api/v1`), header này cho biết đúng bản minor/patch mà server đang chạy. Browser đọc được header này vì nó có trong `Access-Control-Expose-Headers`. Khi báo lỗi, gửi kèm cả `correlation_id` lẫn `X-API-Version`.
- **Rate limit:** 300 request mỗi 60 giây cho mỗi IP trên `/api/*`. Khi bị chặn sẽ nhận `429` kèm `Retry-After`; client chờ đúng số giây đó rồi mới gọi lại.
- **Phân trang:** dùng keyset cursor. Truyền `pagination.next_cursor` vào `?cursor=` cho tới khi `has_more=false`. Không tự tạo hay sửa cursor.
- **Tolerant reader:** bỏ qua các field không biết, vì v1 có thể thêm field mới mà không báo trước (xem [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md)).
- **Giới hạn kích thước:** file import tối đa 5 MB (`413`), phải gửi dạng `multipart/form-data` (`415`), chỉ nhận `.txt`/`.docx` (`400 invalid-document-file`); nội dung gửi AI review tối đa 30 000 ký tự (`422`).

## 6. Hướng phát triển & mô hình cung cấp dịch vụ

**Hướng phát triển:** (1) mở rộng v2 (hiện có 2 route đọc, xem LIFECYCLE-PLAN §2) và chuyển Web IDE sang v2; (2) webhook `document.updated` cho hệ thống bên ngoài; (3) API key cho tích hợp server-to-server, không cần đăng nhập người dùng; (4) tìm kiếm toàn văn theo Điều/Khoản; (5) SDK TypeScript sinh tự động từ OpenAPI.

**Mô hình giá nếu mở public (đề xuất, chưa thu phí):** Freemium kết hợp Tiered subscription. Theo ma trận chọn mô hình ở bài B13 (tr. 12), API là sản phẩm duy nhất và dữ liệu chưa hiếm (văn bản luật là công khai) thì hợp với hai mô hình này.

| Gói | Giá | Giới hạn | Đối tượng |
|---|---|---|---|
| Free | $0 | 300 req/phút, 1 workspace, 20 lượt AI review/ngày | Sinh viên, thử nghiệm |
| Team | $149/tháng | 3 000 req/phút, không giới hạn workspace, 500 lượt AI review/ngày, SLA 99,5% | Vụ pháp chế, văn phòng luật |
| Enterprise | Thoả thuận | Tự triển khai trên tài khoản Cloudflare riêng, chọn LLM riêng | Cơ quan nhà nước (yêu cầu dữ liệu không rời hạ tầng) |

**Kiểm tra giá Team:** chi phí biến đổi lớn nhất là AI. `gemini-3.5-flash-lite` có giá $0,30 / 1 triệu token vào và $2,50 / 1 triệu token ra ([trang giá Google](https://aistudio.google.com/docs/pricing), xem 22/12/2026). Giả định mỗi lượt dùng 10 000 token vào và 2 000 token ra (chưa đo thật) thì mỗi lượt tốn khoảng $0,008; dùng hết 500 lượt/ngày trong 30 ngày tốn khoảng $120, thấp hơn $149. Con số này chưa gồm phí Cloudflare và nhân sự.

Giới hạn quota theo gói có thể làm bằng cách đổi khóa của `RATE_LIMITER` từ IP sang API key, kèm bộ đếm AI theo ngày trong KV.
