# Kế hoạch Vòng đời API — LexIDE (Tuần 15)

Phạm vi: versioning, backward compatibility, kịch bản v1 → v2, migration/deprecation, thông báo consumer, quy trình release, vận hành, xử lý sự cố và bảo trì. Quy tắc gốc nằm ở [`ai-rules/09-versioning.md`](../ai-rules/09-versioning.md).

## 1. Chiến lược versioning

| Thành phần | Quy ước | Ở đâu trong repo |
|---|---|---|
| Phiên bản trên URL | Chỉ ghi **major**: `/api/v1/...` (URI path versioning, dễ nhìn thấy, dễ cache, phù hợp với browser client) | `backend/src/routes/index.ts` |
| Phiên bản hợp đồng | SemVer trong `info.version` của OpenAPI (hiện tại `1.0.0`) | `backend/contracts/openapi.yaml` |
| Phiên bản trên response | Header `X-API-Version: MAJOR.MINOR.PATCH` trên **mọi** response (2xx, 4xx/5xx, CORS preflight), bằng `info.version` với v1 và route hệ thống, bằng `2.0.0` với route `/api/v2`; được expose cho browser qua CORS | `backend/src/lib/version.ts`, middleware trong `backend/src/app.ts` |
| Phiên bản mã nguồn | Git tag `vMAJOR.MINOR.PATCH`; mỗi tag có một mục tương ứng trong CHANGELOG | [`CHANGELOG.md`](../CHANGELOG.md) |
| Endpoint không version | `/healthz`, `/ready`, `/.well-known/jwks.json` theo chuẩn hạ tầng, không gắn version | `system.routes.ts` |

**Thay đổi tương thích ngược** (chỉ tăng minor/patch): thêm endpoint; thêm field optional vào request; thêm field vào response; thêm status/error code mới (client xử lý nhánh `default`). Consumer phải là *tolerant reader*, tức là bỏ qua những field không biết.

**Breaking change** (bắt buộc lên `/api/v2`): xoá hoặc đổi tên field/endpoint; đổi kiểu dữ liệu; field từ optional thành required; bỏ giá trị enum; đổi ý nghĩa status code; đổi định dạng phân trang; siết validation.

### Cổng kiểm tra tự động (đã triển khai)

[`backend/scripts/contract-diff.ts`](../backend/scripts/contract-diff.ts) (~30 dòng) so sánh hai bản OpenAPI và báo các loại breaking sau: operation bị xoá, schema bị xoá, field bị xoá, field đổi kiểu, giá trị enum bị bỏ, field trở thành required. CI chạy script này trên mọi PR, so với `main` (`.github/workflows/ci.yml`, bước *Breaking-change gate*).

Kết quả chạy thực tế:

```text
$ bun scripts/contract-diff.ts <openapi.yaml trước tuần 15> contracts/openapi.yaml
✓ No breaking changes (safe as v1.x minor/patch)      # tuần 15 chỉ thêm 409 cho PUT → minor

$ bun scripts/contract-diff.ts contracts/openapi.yaml contracts/openapi.yaml --demo-v2
✗ BREAKING Document.content: field removed            # exit 1 → PR bị chặn, phải lên /api/v2
```

Các thay đổi của tuần 15 được phân loại như sau:

| Thay đổi | Loại | Lý do |
|---|---|---|
| `PUT /documents/{id}` có thể trả `409 EDIT_CONFLICT` | Tương thích (minor) | Chỉ thêm error code mới. Trước đây cùng tình huống này trả `500`. |
| `GET /documents` (danh sách) không còn đọc `content` từ D1 | Không đổi hợp đồng | `DocumentSummary` vốn không có `content`; chỉ tối ưu câu truy vấn. |
| Khóa rate limit chỉ lấy từ `CF-Connecting-IP` | Không đổi hợp đồng | Thay đổi bảo mật nội bộ (R1 trong SECURITY-REVIEW). |

## 2. Kịch bản v1 → v2: tách nội dung văn bản khỏi metadata

**Trạng thái (22/12/2026):** đã làm 2 route đọc của v2, chạy song song với v1 (pha Pilot). Web IDE chưa chuyển, vẫn dùng v1.

**Vì sao cần v2 mà không sửa thẳng v1:**

1. v1 luôn trả cả nội dung, kể cả khi client chỉ cần tiêu đề, phiên bản hay mục lục.
2. Mở lại một văn bản chưa đổi vẫn phải tải lại từ đầu, vì v1 không có `ETag`.
3. Cách sửa là bỏ field `content` khỏi response. Đó là breaking change (client đọc `doc.content` sẽ hỏng), nên theo SemVer phải lên major mới và giữ v1 thêm 180 ngày.

Số đo với một văn bản khoảng 64 KB (`scripts/demo-v2.sh`, log ở `evidence/week15/demo-v2.txt`):

| Thao tác | v1 | v2 |
|---|---|---|
| Chỉ lấy metadata và mục lục | 65 162 byte | **527 byte** |
| Mở lại, nội dung chưa đổi | 65 162 byte | **0 byte** (`304`) |
| Tải nội dung lần đầu | 65 162 byte | 64 621 byte (cộng 527 byte metadata) |

Lợi ích nằm ở hai trường hợp đầu; lần tải đầu tiên v2 không nhẹ hơn và cần 2 request. Kích thước metadata phụ thuộc mục lục: văn bản nhiều điều khoản thì mục lục dài hơn (văn bản đo chỉ có 1 điều).

**Động cơ (dựa trên số liệu đo):** `GET /api/v1/documents/{id}` trả cả `content`. Với văn bản khoảng 64 KB, mỗi lần mở tab, đổi workspace hay chỉ đọc metadata đều phải tải lại toàn bộ văn bản. Load test tuần 15 cho thấy việc đọc `content` là nút thắt chính: endpoint danh sách tăng từ 19 lên 497 req/s sau khi bỏ cột này (xem [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md)).

| | v1 (hiện tại) | v2 |
|---|---|---|
| Metadata | `GET /api/v1/documents/{id}` trả metadata, `content` và `outline` | `GET /api/v2/documents/{id}` chỉ trả metadata và `outline` |
| Nội dung | Nằm trong JSON ở trên | `GET /api/v2/documents/{id}/content` → `text/plain` có `ETag`; client gửi `If-None-Match` và nhận `304` nếu không đổi |
| Ghi | `PUT /api/v1/documents/{id}` | Chưa có ở v2, tiếp tục ghi bằng `PUT /api/v1/documents/{id}` (dùng chung database) |

**Ảnh hưởng tới consumer:** Web IDE đọc trực tiếp `doc.content` (`frontend/src/lib/stores/ide.svelte.ts:231`). Nếu gọi v2 mà vẫn đọc `doc.content` thì sẽ nhận `undefined` và editor hiển thị trống. Đây là breaking change, đúng như `contract-diff.ts --demo-v2` đã phát hiện.

**Mẫu migration cho consumer:**

```ts
// v1
const doc = await api.get(`/api/v1/documents/${id}`);           editor.set(doc.content);
// v2
const doc = await api.get(`/api/v2/documents/${id}`);
const text = await api.getText(`/api/v2/documents/${id}/content`, { etag: cache[id] }); editor.set(text);
```

## 3. Kế hoạch migration & deprecation (4 pha)

| Pha | Mốc thời gian | Việc làm | Tín hiệu gửi tới consumer |
|---|---|---|---|
| **Plan** | T0 | Viết ADR và migration guide; đặt `deprecated: true` trong OpenAPI cho field `content` của v1 | CHANGELOG mục *Deprecated* |
| **Pilot** | T0 + 2 tuần | Triển khai `/api/v2` song song với v1, dùng chung model/DB, chỉ khác view và route; Web IDE nội bộ chuyển sang v2 trước | Ghi chú phát hành |
| **Migrate** | T0 + 1 → 6 tháng | Mọi response v1 của `GET /documents/{id}` có header deprecation (bên dưới, đã bật sẵn từ pha Pilot); theo dõi tỷ lệ request còn dùng v1 qua trường `path` trong log `request completed` | Header deprecation, banner trong IDE, email tới chủ workspace |
| **Sunset** | T0 + 180 ngày | v1 `GET /documents/{id}` trả `410 Gone` dạng `problem+json` kèm link tới migration guide | `Sunset` đã báo trước từ pha Migrate |

```http
HTTP/1.1 200 OK
Deprecation: @1798761600
Sunset: Wed, 30 Jun 2027 00:00:00 GMT
Link: <https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12/blob/main/project/docs/LIFECYCLE-PLAN.md>; rel="deprecation"
```

Các header theo RFC 9745 (`Deprecation`) và RFC 8594 (`Sunset`). Chỉ cho v1 sunset khi lưu lượng v1 dưới 5% trong 30 ngày liên tiếp. Nếu chưa đạt, lùi mốc Sunset và thông báo lại.

**Kênh thông báo consumer:** (1) CHANGELOG và GitHub Release; (2) OpenAPI có `deprecated: true` và Redoc hiển thị gạch ngang; (3) header trên từng response; (4) banner trong Web IDE; (5) email tới OWNER của workspace còn gọi v1 (lấy từ log).

## 4. Quy trình release

```text
nhánh feature → PR (≥1 review) → CI: typecheck · OpenAPI lint · breaking-change gate · bun test · E2E wrangler · deploy dry-run
→ merge main → CD: migrate D1 remote → deploy backend → deploy frontend → smoke-live.sh → git tag vX.Y.Z + CHANGELOG
```

- **Migration chỉ được thêm mới** (`migrations/NNNN_*.sql`) và phải tương thích với code cũ, để có thể rollback code mà không phải rollback DB.
- **Rollback:** `npx wrangler rollback` (Worker quay về bản deploy trước, mất vài giây). Nếu dữ liệu D1 bị hỏng, dùng `npx wrangler d1 time-travel restore lexide-backend-db --timestamp=<ISO>`.
- Secrets (`AI_API_KEY`, ...) chỉ được nạp qua `wrangler secret put`, không bao giờ nằm trong git.

## 5. Vận hành & monitoring

| Tín hiệu | Nguồn | Ngưỡng cảnh báo đề xuất |
|---|---|---|
| Liveness / readiness | `GET /healthz`, `GET /ready` (kiểm D1 và KV JWKS) | `/ready` khác 200 trong 2 lần kiểm liên tiếp |
| Tỷ lệ lỗi 5xx | Workers Analytics và log JSON `request completed` (`status`, `duration_ms`) | > 1% trong 5 phút |
| Latency p95 | Workers Analytics | `GET /documents/{id}` > 300 ms (mốc local: p95 124 ms ở 50 VU) |
| 429 / brute force | Log có `status:429` trên `path:/api/v1/auth/login` | Tăng đột biến từ một IP |
| Truy vết request | `X-Correlation-Id` có trong mọi response và mọi dòng log | Dùng `wrangler tail --search <id>` |
| Xác định bản đang chạy | `X-API-Version` có trong mọi response | `curl -sI <host>/healthz \| grep -i x-api-version`; so với git tag để biết deploy đã lên chưa |

## 6. Khắc phục sự cố (runbook rút gọn)

1. **Phát hiện:** cảnh báo, hoặc người dùng gửi `X-Correlation-Id` hiển thị trên panel OUTPUT của IDE.
2. **Khoanh vùng:** `npx wrangler tail lexide-backend --search <correlation-id>` để xem path, status, duration_ms và workspace_id.
3. **Giảm thiểu:** nếu lỗi do bản deploy mới thì `wrangler rollback`. Nếu do AI provider thì endpoint AI đã tự trả `503`, các luồng khác không bị ảnh hưởng (ADR-05).
4. **Sửa và chặn tái diễn:** viết test tái hiện lỗi trước, sau đó mới sửa. Ví dụ thật trong tuần 15: load test phát hiện hai `PUT` đồng thời gây `500`. Nhóm thêm test tái hiện (`integration.test.ts`), sửa bằng optimistic concurrency trả `409`, rồi xác nhận test fail khi chưa có bản sửa.
5. **Postmortem:** ghi vào CHANGELOG mục *Fixed* kèm commit.

## 7. Bảo trì sau triển khai

- **Hằng tháng:** cập nhật dependency (`bun outdated`) và chạy lại toàn bộ test; rà lại bảng rủi ro R2–R7 trong [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md).
- **Xoay khóa JWT:** khóa có `kid` (`lexide-rsa-xxxx`). Quy trình: thêm khóa mới vào JWKS, ký token bằng khóa mới, giữ khóa cũ trong JWKS ít nhất bằng TTL của access token, sau đó gỡ khóa cũ. Lưu ý: hiện JWKS mới chứa 1 khóa, nên việc hỗ trợ nhiều khóa cùng lúc là hạng mục cần làm trước lần xoay đầu tiên.
- **Dọn dữ liệu:** định kỳ xoá refresh token đã hết hạn hoặc đã bị thu hồi (có thể dùng Cron Trigger).
- **Chạy lại load test** (`scripts/load/run-load.sh`) trước mỗi release có thay đổi model hoặc truy vấn, so sánh với `docs/evidence/week15/perf-results.jsonl`.
