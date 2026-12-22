# BÁO CÁO CUỐI KỲ — LexIDE (Final Defense, Tuần 15)

**Môn:** Kiến trúc Hướng dịch vụ (INT3503E_2) · **Nhóm 12** · **Bản phát hành:** tag `v1.0.0` · **Ngày:** 15/12/2026

| | |
|---|---|
| Repository | https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12 (thư mục `project/`) |
| Live | Frontend `https://lexide-frontend.nampe.workers.dev` · API `https://lexide-backend.nampe.workers.dev` |
| OpenAPI | [`backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml) · HTML: [`docs/api/index.html`](./api/index.html) |
| Bằng chứng | [`docs/evidence/week15/`](./evidence/week15/README.md): 8 ảnh Terminal.app thật cùng log, JUnit và JSONL thô |

> **Tóm tắt một câu:** LexIDE là API quản lý, soạn thảo và rà soát văn bản luật (25 operation) chạy trên Cloudflare Workers, gồm 23 test backend chạy trên D1 thật với 96,6% coverage, load test k6 giữ SLO tới 200 user với 0% lỗi, và 5 lỗi đang mở được công bố kèm test tái hiện. Load test phát hiện và giúp sửa 2 lỗi thật: tăng thông lượng ×26 và loại bỏ lỗi 500 khi sửa đồng thời. Kế hoạch v1 → v2 có cổng CI tự động chặn breaking change.

---

## 1. Automated testing (chi tiết: [`TEST-REPORT.md`](./TEST-REPORT.md))

| Loại | Kết quả | Ảnh |
|---|---|---|
| Unit, integration, contract (Ajv so với OpenAPI) | Backend **23/23 pass** (gồm 6 test security); **5 lỗi đang mở** (`bun run test:bugs`, xem TEST-REPORT mục 3) | `backend-tests.txt`, `known-bugs.txt` |
| Coverage | Backend **96,64% lines / 97,54% functions**; frontend 70,95% lines | `backend-tests.txt` |
| Security | **6/6** (S1–S5) | `security-tests.txt` |
| E2E Newman trên `wrangler dev` | **29/29 request, 62/62 assertion**; audit xác nhận log không chứa credential | 03 |
| OpenAPI lint (redocly) | Hợp lệ | 01 |

**Phần chưa được kiểm thử:** component Svelte (cần Playwright); nội dung trả về từ LLM thật (chỉ kiểm hợp đồng bằng mock); hành vi trên D1 production và rate limit phân tán theo từng PoP.

## 2. Hiệu năng (chi tiết: [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md))

**Điều kiện đo:** Apple M4 10 nhân · `wrangler dev` (workerd) + D1 local · closed model, không có think time · mỗi lượt 30 giây · 50 văn bản × 64 KB · tắt rate limiter (trừ lượt burst).

| Workload | VUs | Throughput | p50 | p95 | Error |
|---|---|---|---|---|---|
| read `GET /documents/{id}` | 10 / 50 / 100 | 426 / 456 / 474 req/s | 23 / 107 / 210 ms | 28 / 124 / 235 ms | 0% |
| write `PUT` | 50 | 335 req/s | 149 ms | 178 ms | 0% (392 × 409 là xung đột hợp lệ) |
| mixed (50% list · 20% get · 10% outline · 10% create · 10% update) | 50 | 467 req/s | 106 ms | 130 ms | 0% |
| login (PBKDF2 100k) | 10 | 132 req/s | 74 ms | 84 ms | 0% |
| burst, bật limiter | 20 | — | — | — | 297 × 200, sau đó 17 358 × 429 |

**Load test k6 theo user flow (22/12/2026):** giữ SLO (p95 đọc < 300 ms) tới 200 user, vượt ở 400 user (p95 1,2 s, ~280 req/s), 0% lỗi kể cả ở 800 user.

**Hai vấn đề load test phát hiện, cả hai đã sửa:**

1. **Nút thắt `GET /documents`:** câu truy vấn `SELECT *` đọc cả `content` (64 KB) của mọi dòng rồi bỏ đi. Sau khi chỉ chọn các cột tóm tắt: **19 → 497 req/s (×26), p50 2 558 → 99 ms** (ảnh 05, commit `a7134dc`).
2. **Lỗi 500 khi hai `PUT` đồng thời:** 0,9–3,8% request bị lỗi do vi phạm khóa chính `document_versions`. Đã sửa bằng optimistic concurrency, trả `409 EDIT_CONFLICT` (commit `04bb05d`); có test tái hiện, và test này fail nếu gỡ bản sửa.

## 3. Security review (chi tiết: [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md))

- **AuthN:** RS256 cùng JWKS, chống algorithm confusion (`alg=none` và HS256 đều bị từ chối), refresh rotation có phát hiện token dùng lại, không lộ email nào tồn tại khi đăng nhập sai.
- **AuthZ / truy cập chéo:** A1–A5 đều bị chặn. Bob dùng ID văn bản của Alice qua workspace của chính mình nhận `404` (không lộ việc ID đó tồn tại). VIEWER ghi nhận `403`.
- **Validation:** Zod `.strict()`; SQL injection được xử lý như dữ liệu thường; XML trong `.docx` giới hạn 10 MB để chống zip-bomb.
- **Dữ liệu nhạy cảm:** response không chứa hash hay salt; JWKS không chứa khóa bí mật; lỗi 500 không lộ stack trace; log không có credential.
- **Rate limit và logging:** **đã sửa lỗ hổng R1**: kẻ tấn công có thể giả mạo `X-Forwarded-For` để vượt giới hạn brute-force (`413b849`). Mọi response và mọi dòng log đều có `X-Correlation-Id`.
- **Rủi ro còn mở, có khuyến nghị:** R2 chưa giới hạn kích thước `content`, R3 access token còn hiệu lực sau logout, R4 CORS `*`, R5 limiter dùng chung bucket, R6 PBKDF2 100k vòng, R7 thiếu security headers, **R8 refresh token đổi được nhiều lần khi gửi đồng thời**.

## 4. Quản lý vòng đời API (chi tiết: [`LIFECYCLE-PLAN.md`](./LIFECYCLE-PLAN.md))

- URI major versioning `/api/v1`, SemVer trong `info.version` và git tag, CHANGELOG theo Keep a Changelog, ADR-06.
- **Kịch bản v1 → v2:** tách `content` khỏi `GET /documents/{id}` sang `/content` có ETag, xuất phát từ số liệu hiệu năng. Đã làm 2 route v2 chạy song song v1 (demo: `scripts/demo-v2.sh`, kết quả: `evidence/week15/demo-v2.txt`). Consumer bị ảnh hưởng là Web IDE (`ide.svelte.ts:231` đọc `doc.content`).
- **Cổng CI `contract-diff.ts`:** các thay đổi tuần 15 cho exit 0 (tương thích); kịch bản v2 cho exit 1 vì xoá field `Document.content` (ảnh 07).
- **Deprecation:** 4 pha Plan → Pilot → Migrate → Sunset (180 ngày), header `Deprecation`/`Sunset`/`Link`, sau đó trả `410 Gone`. Thông báo consumer qua 5 kênh.
- **Release và vận hành:** PR → CI (thêm cổng breaking-change) → CD (migrate D1, deploy, smoke test) → tag. Rollback bằng `wrangler rollback` hoặc D1 time-travel. Theo dõi qua `/ready`, tỷ lệ 5xx và p95; runbook xử lý sự cố dựa trên correlation id.

## 5. API as a Product & DX (chi tiết: [`API-GUIDE.md`](./API-GUIDE.md))

- **Consumer và giá trị:** lưu dự thảo có lịch sử phiên bản, tự tách cấu trúc Chương/Điều/Khoản/Điểm, AI rà soát bằng một lời gọi, làm việc nhóm có phân quyền.
- **Chỉ số thành công:** time-to-first-call dưới 10 phút; tỷ lệ 5xx dưới 0,1%; p95 đọc dưới 300 ms; 0 breaking change ngoài lịch.
- **Quickstart:** `scripts/quickstart.sh` chạy 12 request trong **0,18 giây** (ảnh 06). Tài liệu có hướng dẫn xác thực, bảng quyền theo vai trò, ví dụ request/response thật, quy ước lỗi, rate limit và phân trang.
- **Hướng phát triển:** v2 kèm ETag, webhook, API key cho server-to-server, SDK sinh từ OpenAPI; mô hình cung cấp Free / Team / Enterprise.

## 6. Setup CI/CD (GitHub Actions → Cloudflare)

**Pipeline** (`.github/workflows/ci.yml`, `cd.yml`):

```text
PR / push main ──► CI (3 job song song)
   ├─ verify-two-workers : đúng 2 wrangler.jsonc, 1 D1 duy nhất
   ├─ backend-ci          : typecheck · OpenAPI lint · breaking-change gate (PR) · bun test · E2E wrangler · deploy --dry-run
   └─ frontend-ci         : typecheck · bun test · build
CI xanh trên main ──► CD (workflow_run, hoặc chạy tay bằng workflow_dispatch)
   kiểm tra token → bun install → migrate D1 remote → deploy backend → đẩy AI_API_KEY → deploy frontend → smoke-live.sh → summary
```

**Secret: chỉ 2 cái, đều nằm trong GitHub Actions secrets**

| Secret | Dùng ở đâu | Ghi chú |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Mọi bước wrangler trong CD | Quyền: Workers Scripts Edit, **D1 Edit**, Workers KV Storage Read, Account Settings Read. Wrangler tự lấy account ID từ token, không cần secret riêng. |
| `AI_API_KEY` | CD đẩy vào Worker bằng `wrangler secret put` (qua stdin) | Không bắt buộc: nếu thiếu, AI review trả `503`, các chức năng khác vẫn chạy. |

Các giá trị không bí mật được hard code trong `wrangler.jsonc`: `AI_API_URL` (endpoint Gemini dạng OpenAI-compatible), `AI_MODEL`, ID của D1/KV, URL frontend.

**Các sự cố gặp khi dựng pipeline và cách xử lý** (mỗi dòng đều có commit hoặc run làm bằng chứng):

| # | Triệu chứng | Nguyên nhân | Xử lý |
|---|---|---|---|
| 1 | CI trên `main` đỏ liên tục từ tuần 14 (`b686a89`), nên CD không bao giờ chạy | Script Python nhúng trong YAML có `\"` bên trong f-string, gây `SyntaxError` | Viết lại dòng assert (`a115aa9`) |
| 2 | Frontend CI fail ngẫu nhiên | Vite SSR khởi động chậm hơn timeout 5 giây của `beforeAll` trên runner | Nâng timeout lên 60 giây; CI xanh từ `ff1b7fd` |
| 3 | CD dừng ở bước "Verify Cloudflare credentials" | Repo chưa có secret | Thêm `CLOUDFLARE_API_TOKEN` và `AI_API_KEY` |
| 4 | Migrate D1 lỗi `code: 7403` | Token tạo từ mẫu "Edit Cloudflare Workers" thiếu quyền D1 | Thêm quyền **D1: Edit** cho token (giá trị token không đổi) |
| 5 | Smoke test pass nhưng AI review trả `503` ("provider returned HTTP 404") | Google đã ngừng `gemini-2.5-flash` | Đổi `AI_MODEL` sang `gemini-3.5-flash-lite` (`8f223ce`) |
| 6 | Sau khi đổi model, AI review vẫn `503` nhưng giờ là "HTTP 400" | Gemini từ chối key: gửi thử một key giả cũng nhận đúng 400 `Please pass a valid API key` | Set lại `AI_API_KEY` hợp lệ; thêm `scripts/check-ai-key.sh` vào CI và CD để key sai làm pipeline fail ngay, smoke test bắt buộc AI review 200 (`b83f06c`) |

Bằng chứng: ảnh 08 (`gh secret list`, `gh run list`, các bước CD). Pipeline fail ngay khi `AI_API_KEY` thiếu hoặc bị Gemini từ chối (job `Verify AI_API_KEY` trong CI; CD chỉ chạy khi CI xanh). Bước kiểm key riêng trong CD đã được bỏ (16/12/2026) vì trùng với CI.

**Kết quả (15/12/2026):** push `8f223ce` lên `main` thì CI [run 49583859633] xanh, và CD [run 49584045063] **tự chạy theo `workflow_run` và thành công**: migrate D1, deploy 2 Worker, đẩy `AI_API_KEY`, smoke test production pass. Production đang chạy đúng `main`. Sau khi thay key: CI [run 49587844166] có job `Verify AI_API_KEY` xanh, CD [run 49588044650] deploy `b83f06c` và smoke test production báo **AI review 200** (model `gemini-3.5-flash-lite`).

**Bài học riêng về CI/CD:** CI đỏ kéo dài làm CD "im lặng" không deploy, và không ai nhận ra vì production vẫn trả 200 với bản cũ. Smoke test từng coi `503` là "expected" nên che mất lỗi 404/400 của Gemini; giờ CI kiểm key trực tiếp với nhà cung cấp và smoke test production bắt buộc `200`.

## 7. So sánh yêu cầu ban đầu ↔ kết quả cuối

| Yêu cầu (SRS) | Kết quả `v1.0.0` |
|---|---|
| FR-01 Trạng thái hệ thống, JWKS | ✓ `/healthz`, `/ready`, `/.well-known/jwks.json` |
| FR-02 Định danh, phiên đăng nhập | ✓ RS256, refresh rotation, `Idempotency-Key` |
| FR-03 Workspace và RBAC | ✓ OWNER/EDITOR/VIEWER; VIEWER bị khóa ghi (PR #23) |
| FR-04 Kho văn bản, nhập tệp | ✓ CRUD, tìm kiếm, phân trang cursor (PR #24), `.txt`/`.docx` |
| FR-05 Phiên bản, mục lục | ✓ Tự tăng version, cây Chương → Điểm; thêm `409` khi sửa đồng thời |
| FR-06 AI review một lời gọi | ✓ Backend (#12) và bảng PROBLEMS trên IDE (#15); trả `503` khi AI lỗi |
| NFR Contract-first, RFC 9457, truy vết | ✓ OpenAPI 3.1 (25 operation), Ajv, Problem Details, `X-Correlation-Id` |

**Thay đổi phạm vi so với ban đầu:** ở tuần 13 nhóm dự định chạy 3 backend Worker cùng Service Bindings, Queues và pipeline AI nhiều tầng. Tuần 14 nhóm gộp lại thành **2 Worker theo Modular Monolith MVC** và AI một lời gọi (ADR-01, ADR-05), vì kiến trúc nhiều Worker làm tăng độ phức tạp vận hành trong khi chưa có tải thực tế nào đòi hỏi tách dịch vụ.

**Hạn chế còn lại:** rủi ro R2–R7; chưa có test UI (Playwright); số liệu hiệu năng đo trên máy local nên chỉ dùng để so sánh trước/sau; v2 mới có 2 route đọc, Web IDE vẫn dùng v1; chưa hỗ trợ cộng tác real-time, OCR/PDF hay tách cấp `Mục` ([`LIMITATIONS.md`](./LIMITATIONS.md)).

## 8. Lịch sử thay đổi quan trọng & Git

| Mốc | Nội dung | Bằng chứng |
|---|---|---|
| Tuần 11–12 | Chốt đề tài qua TrafficLex → LexImpact | PR #1–#3 |
| Tuần 13 | 3 backend Worker SOA, SvelteKit IDE; chia 5 nhánh cho 5 thành viên | PR #4–#11 |
| Tuần 14 | Gộp về 2 Worker MVC, CI/CD; AI review; RBAC (issue #13); phân trang (issue #14) | `e18c533`, `395291d`, PR #23 (1 review), PR #24 |
| Tuần 15 | Security suite, load test, 2 bản sửa lỗi hiệu năng/đồng thời, sửa R1, lifecycle, DX, release | 30 commit từ `413b849` tới tag `v1.0.0` |

**Issues và PR (GitHub, 22/12/2026):** đã đóng 11 issue (#12–#22); còn mở #25, #26, #27. Đã gộp 13 PR (#1–#11, #23, #24), trong đó PR #23 có 1 review; PR #28 còn mở.

**Git contributions** (`git log --all --no-merges`, tính đến 15/12/2026):

| Thành viên (GitHub) | Commit | Dòng +/− | Phần phụ trách chính |
|---|---|---|---|
| Bùi Hùng Nam (`NamPE286`) | 79 | +66 596 / −32 029 | Library service (tuần 13), gộp kiến trúc 2 Worker MVC, CI/CD, AI review, Web IDE AI, toàn bộ hạng mục tuần 15 |
| Nguyễn Sơn (`Nostagi`) | 9 | +19 150 / −2 397 | Contracts OpenAPI/AsyncAPI, ADR (tuần 13); phân trang cursor và lọc văn bản (#14, PR #24) |
| Ngô Anh Tú (`NgoAnhTu`) | 9 | +6 018 / −2 117 | SvelteKit VSCode IDE, Ajv contract tests, E2E Wrangler, tài liệu tuần 13 |
| Bùi Hải Phương (`PhuongBui69`) | 6 | +2 165 / −469 | API Gateway (CORS, JWKS, rate limit) tuần 13; RBAC VIEWER và chuẩn hóa lỗi (#13, PR #23) |
| `someRandomEdu` *(điền họ tên)* | 6 | +1 994 / −803 | Identity service: RS256 JWT/JWKS, refresh rotation, workspace (tuần 13) |

> Số dòng có cả file sinh tự động (lockfile, HTML Redoc, bundle) nên chỉ mang tính tham khảo. Số commit và PR phản ánh đóng góp sát hơn.

## 9. Bài học

1. **Đo trước, tối ưu sau.** Cả 2 lỗi lớn nhất (`SELECT *`, race khi `PUT`) không bị unit test phát hiện mà chỉ lộ ra dưới tải đồng thời. Load test vừa là công cụ đo hiệu năng, vừa là công cụ tìm bug.
2. **Test phải mô phỏng đúng hạ tầng.** Mock D1 ban đầu không chạy `batch` trong transaction nên che mất race condition. Sửa mock cho giống D1 thật (`c6dd08e`) thì test mới tái hiện được lỗi.
3. **Đừng tin header do client gửi.** Lỗ hổng R1 nằm ở một fallback trông vô hại (`?? x-forwarded-for`).
4. **Đơn giản hóa kiến trúc là quyết định đúng.** Từ 3 Worker cùng Queues gộp về 2 Worker giúp nhóm có thời gian làm chất lượng (test, bảo mật, hiệu năng) thay vì chỉ lo vận hành hạ tầng.
5. **Hợp đồng là sản phẩm.** Khi OpenAPI là nguồn sự thật duy nhất, việc kiểm tra breaking change bằng máy (`contract-diff.ts`) chỉ tốn khoảng 30 dòng code.

---

## Phụ lục A — Kịch bản bảo vệ (khoảng 15 phút, phần lớn thời gian dành cho bằng chứng chất lượng)

| Phút | Nội dung | Thao tác / bằng chứng |
|---|---|---|
| 0–1 | Giới thiệu, kiến trúc 2 Worker | Slide 1–2 |
| 1–3 | Demo nghiệp vụ ngắn trên IDE: đăng nhập → mở dự thảo → sửa → Ctrl+S thành v2 → OUTLINE → AI review → PROBLEMS | `npm run dev:seed`, tài khoản `demo@lexide.vn` |
| 3–5 | Automated tests và coverage | Chạy trực tiếp `scripts/test-report.sh` (~20 s) hoặc ảnh 01, 02 |
| 5–8 | **Security live:** IDOR và brute force | `scripts/test-report.sh security` (ảnh 02); giải thích A3 trả 404 thay vì 403 và R1 |
| 8–11 | **Performance live:** trước/sau khi sửa `SELECT *`, lỗi 409 khi sửa đồng thời | `DURATION=10 scripts/load/run-load.sh compare` (~1 phút) hoặc ảnh 04, 05 |
| 11–13 | **Thay đổi API ảnh hưởng consumer:** v1 → v2 | `bun run contracts:diff … --demo-v2` (ảnh 07): exit 1, chỉ ra `ide.svelte.ts:231` |
| 13–14 | Quickstart / DX | `scripts/quickstart.sh` (ảnh 06), mở `docs/api/index.html` |
| 14 | Setup CI/CD | Slide 11, ảnh 08; mở tab GitHub Actions run 49584045063 |
| 14–15 | Tổng kết, hạn chế, đóng góp | Slide 12 |

**Phương án dự phòng:** nếu mất mạng thì chạy toàn bộ trên local (không cần Internet). Nếu AI lỗi, trình bày việc API trả `503` mà các chức năng khác vẫn chạy (đây chính là một tính năng). Nếu máy chậm, dùng 7 ảnh trong `docs/evidence/week15/`.

## Phụ lục B — Câu hỏi giảng viên có thể hỏi & ý trả lời

| Câu hỏi | Ý chính để trả lời | Người trả lời gợi ý |
|---|---|---|
| Vì sao số đo local có ý nghĩa? | Chỉ dùng để **so sánh tương đối** trước/sau trên cùng máy và cùng cấu hình; mọi điều kiện đều được ghi lại. Trên Cloudflare, Worker tự scale nên D1 sẽ là điểm nghẽn tiếp theo. | Nam |
| p95 / p99 tính thế nào? | Lưu latency của từng request, sắp xếp, lấy phần tử ở vị trí 95% / 99% (`load.ts`). | Nam |
| Vì sao 409 không tính là lỗi? | Đó là phản hồi đúng theo hợp đồng cho xung đột ghi. Client tải lại và lưu lại. Lỗi thật là 5xx. | Nam |
| Bob đoán được ID văn bản của Alice thì sao? | Mọi query đều lọc `AND workspace_id = ?`; không phải thành viên thì nhận 403, dùng workspace khác thì nhận 404 (test A2, A3). | Phương |
| Vì sao VIEWER vẫn được gọi GET? | Đúng ma trận quyền trong SRS §2.2: VIEWER được đọc, không được ghi hay gọi AI. | Phương |
| JWT bị lộ thì làm gì? | Access token có TTL 1 giờ (R3). Refresh token bị thu hồi khi logout hoặc khi phát hiện dùng lại. Đề xuất rút TTL xuống 15 phút hoặc dùng denylist `jti`. | someRandomEdu |
| Phân trang cursor khác offset thế nào? | Keyset `(updated_at, id)`: ổn định khi có bản ghi mới chen vào, không phải quét bỏ qua các dòng trước. | Sơn |
| Khi nào bắt buộc lên v2? | Khi xoá hoặc đổi tên field, đổi kiểu, chuyển optional thành required, siết validation; CI `contract-diff.ts` tự phát hiện. | Sơn / Nam |
| CI/CD cần những secret nào? | Chỉ 2: `CLOUDFLARE_API_TOKEN` (wrangler tự suy account từ token) và `AI_API_KEY` (CD đẩy vào Worker). Mọi giá trị không bí mật đều hard code trong `wrangler.jsonc`. | Nam |
| Contract test làm gì? | Ajv đối chiếu response thật với schema trong `openapi.yaml`; 22 response trên 18 operation. | Tú |
| Vì sao bỏ kiến trúc 3 Worker? | Service Bindings và Queues làm tăng độ phức tạp deploy và debug mà chưa có nhu cầu scale độc lập; Modular Monolith vẫn giữ ranh giới module và MVC được test tự động. | Cả nhóm |
