# LexIDE — Nền tảng Quản lý, Soạn thảo & Rà soát Văn bản Luật (SOA)

Hệ thống chạy hoàn toàn trên **Cloudflare Workers / Wrangler** với **đúng 2 Workers** (không microservice, không Service Bindings, không Queues, không Docker):
- **Backend Worker (`lexide-backend`)** trong [`project/backend/`](./backend/): Modular Monolith theo chuẩn **MVC** (`models/`, `views/`, `controllers/`, `routes/`, `validators/`, `middlewares/`, `lib/`), dùng 1 Cloudflare D1 (`lexide-backend-db`), 1 KV (`KV`) và `RATE_LIMITER`.
- **Frontend Worker (`lexide-frontend`)** trong [`project/frontend/`](./frontend/): SvelteKit 2 + Svelte 5 + CodeMirror 6 (VS Code Dark Modern UI) + Workers Static Assets + `/config.json`.

---

## Tài liệu dự án

| Tài liệu | Vai trò |
|---|---|
| [`docs/SRS.md`](./docs/SRS.md) | Đặc tả **nghiệp vụ**, tác nhân, quy tắc miền (domain rules), thực thể dữ liệu & phạm vi MVP (bao gồm AI 1 lời gọi đơn). |
| [`backend/contracts/openapi.yaml`](./backend/contracts/openapi.yaml) | **Single Source of Truth** cho toàn bộ API routes, tham số, request/response schemas và chuẩn lỗi RFC 9457. |
| [`docs/DESIGN-DECISIONS.md`](./docs/DESIGN-DECISIONS.md) | Các quyết định kiến trúc (ADR-01..ADR-05: 2-Worker MVC, RS256 JWKS, D1/KV, Contract-First/Zod, 1-call AI). |
| [`docs/LIMITATIONS.md`](./docs/LIMITATIONS.md) | Hiện trạng đã triển khai, phần MVP còn lại và các giới hạn kỹ thuật ngoài phạm vi. |
| [`docs/DEMO-RUNBOOK.md`](./docs/DEMO-RUNBOOK.md) | Runbook demo, phương án dự phòng mất mạng/AI lỗi, bảng tra nhanh 23 endpoint & checklist deploy. |
| [`docs/API-GUIDE.md`](./docs/API-GUIDE.md) | **Quickstart cho developer**: xác thực, workflow tích hợp với request/response thật, quy ước lỗi, hướng phát triển (`scripts/quickstart.sh`). |
| [`docs/LIFECYCLE-PLAN.md`](./docs/LIFECYCLE-PLAN.md) | Versioning, kịch bản v1 → v2, deprecation/migration, release, monitoring, xử lý sự cố. |
| [`docs/TEST-REPORT.md`](./docs/TEST-REPORT.md) · [`SECURITY-REVIEW.md`](./docs/SECURITY-REVIEW.md) · [`PERFORMANCE-REPORT.md`](./docs/PERFORMANCE-REPORT.md) | Kết quả kiểm thử, đánh giá bảo mật và hiệu năng tuần 15 (bằng chứng trong `docs/evidence/week15/`). |
| [`docs/FINAL-REPORT.md`](./docs/FINAL-REPORT.md) | Báo cáo cuối kỳ: tổng kết kỹ thuật, hạn chế, bài học, đóng góp cá nhân. |
| [`CHANGELOG.md`](./CHANGELOG.md) | Lịch sử phiên bản; bản phát hành cuối kỳ là tag `v1.0.0`. |
| [`ai-rules/README.md`](./ai-rules/README.md) | Bộ quy chuẩn SOA, MVC, bảo mật và kiểm thử áp dụng cho cả nhóm. |

---

## Phạm vi MVP & Chuẩn kỹ thuật SOA

- **Đã triển khai:**
  - System discovery, `/healthz`, `/ready` (kiểm tra D1 + KV JWKS) và `/.well-known/jwks.json`.
  - Xác thực RS256 JWT + Refresh Token Rotation (phát hiện dùng lại token, thu hồi toàn bộ family) + `Idempotency-Key`.
  - Multi-Workspace cô lập dữ liệu theo `X-Workspace-Id`, quản lý thành viên (`OWNER | EDITOR | VIEWER`) và khóa thao tác ghi + AI đối với `VIEWER` (`403 FORBIDDEN`).
  - Kho văn bản (`CORPUS | DRAFT`): CRUD, tìm kiếm/lọc, phân trang cursor, nhập `.txt`/`.docx`, tự động tăng phiên bản và tách cây mục lục `Chương → Điều → Khoản → Điểm`.
  - Rà soát dự thảo bằng AI 1 lời gọi đồng bộ (`POST /api/v1/documents/:id/ai-review`), tích hợp trực tiếp vào bảng `PROBLEMS` trên Web IDE (`lexide-frontend`) kèm điều hướng nhảy dòng và xử lý lỗi RFC 9457 (`403`/`422`/`503`).
  - Web IDE (`lexide-frontend`) kết nối trực tiếp API thật, hiển thị `X-Correlation-Id` và lỗi chuẩn RFC 9457.
- **Cơ chế Validation & Chất lượng:**
  - Thiết kế Contract-First bằng OpenAPI 3.1 (`bun run contracts:lint` qua `@redocly/cli`) + AJV contract tests (`tests/contract.test.ts`).
  - Validation đầu vào runtime bằng Zod (`@hono/zod-validator` trong `src/validators/`) + chuẩn lỗi **RFC 9457** `application/problem+json` kèm `X-Correlation-Id`.
  - Kiểm tra ranh giới tầng MVC tự động qua `tests/mvc-layers.test.ts`.

---

## Cài đặt từ bản phát hành `v1.0.0`

Yêu cầu: Bun ≥ 1.2, Node.js 22 (dùng cho `npx wrangler`), `jq` (chỉ cần cho quickstart). Không cần Docker hay tài khoản Cloudflare để chạy local.

```bash
git clone https://github.com/NamPE286/HK1_2627_INT3503E_2_NHOM12.git
cd HK1_2627_INT3503E_2_NHOM12 && git checkout v1.0.0 && cd project
(cd backend && bun install) && (cd frontend && bun install)
npm run dev:seed            # IDE: http://localhost:8788 · API: http://localhost:8080
scripts/quickstart.sh       # (terminal khác) chạy workflow tích hợp mẫu
scripts/test-report.sh      # test + coverage + OpenAPI lint
```

## Chạy cục bộ (Wrangler)

### Cách nhanh nhất: chạy cả Backend + Frontend từ `project/`
```bash
cd project
npm run dev          # Migrate + build FE + chạy 2 Workers bằng Wrangler
npm run dev:seed     # Tương tự, kèm seed dữ liệu mẫu
npm run clear        # Reset sạch local D1/KV và chạy lại migrations
npm run clear:seed   # Reset sạch local D1/KV và seed lại dữ liệu mẫu
```

### 1. Backend Worker (`http://localhost:8080`)
```bash
cd project/backend
bun install
cp .dev.vars.example .dev.vars  # Tùy chọn: điền AI_API_KEY để bật AI Review
bun run db:migrate
bun run db:seed                 # Seed 3 tài khoản demo: OWNER, EDITOR, VIEWER (Password123!)
bun run typecheck
bun run contracts:lint
bun run test
./scripts/e2e.sh
bun run dev
```

**Tài khoản demo cục bộ** (Workspace `Vụ Pháp chế — Demo`): `demo@lexide.vn` (`OWNER`), `editor@lexide.vn` (`EDITOR`), `viewer@lexide.vn` (`VIEWER`) — mật khẩu `Password123!`.

### 2. Frontend Worker (`http://localhost:8788`)
```bash
cd project/frontend
bun install
bun run typecheck
bun run test
bun run build
bun run dev:worker
```

---

## Deploy lên Cloudflare (2 Workers)

1. Nạp `AI_API_KEY` (khi deploy tay; CD tự lấy từ GitHub secret `AI_API_KEY`. `AI_API_URL`, `AI_MODEL` đã cố định trong `wrangler.jsonc`), chạy migration lên D1 (`lexide-backend-db`) và deploy Backend Worker (`lexide-backend`):
   ```bash
   cd project/backend
   npx wrangler secret put AI_API_KEY --config wrangler.jsonc
   bun run db:migrate:remote
   ./scripts/deploy-backend.sh
   ```
2. Deploy Frontend Worker (`lexide-frontend`):
   ```bash
   cd project/frontend
   ./scripts/deploy-frontend.sh
   ```
3. Chạy smoke test trên môi trường live:
   ```bash
   ./project/scripts/smoke-live.sh
   ```

---

## Postman Collection & Newman

- Collection: [`postman/lexide-backend.postman_collection.json`](./postman/lexide-backend.postman_collection.json) (7 folders, 29 requests — 1 request cho mỗi API route + method, thêm 3 error case)
- Production Environment: [`postman/lexide-prod.postman_environment.json`](./postman/lexide-prod.postman_environment.json)
- Local Environment: [`postman/lexide-local.postman_environment.json`](./postman/lexide-local.postman_environment.json)

Chạy tự động trên production bằng Newman:
```bash
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-prod.postman_environment.json \
    --working-dir project/postman \
    --bail
```

### Yaak Workspace (Directory Sync)

- Thư mục [`yaak/`](./yaak/) chứa workspace Yaak chuẩn Directory Sync (1 workspace, 3 environments, 7 folders, 29 requests), tương thích 1-1 với [`postman/`](./postman/).
- Trong Yaak, chọn **Create Workspace → Directory Sync** và trỏ vào `project/yaak/` một lần duy nhất — mọi thay đổi sau `git pull` sẽ tự đồng bộ mà không cần re-import.
- Khi cập nhật Postman collection hoặc environment, chạy lại lệnh sau để đồng bộ sang `project/yaak/`:
  ```bash
  cd project && npm run yaak:sync
  ```
- Lưu ý: các script test JS tự động (`pm.test(...)`) chỉ chạy qua Postman/Newman; Yaak dùng cho gọi API tương tác.

---

## CI/CD (GitHub Actions)

- **CI** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)): chạy trên mỗi PR và push vào `main` (`verify-two-workers`, `backend-ci`, `frontend-ci`).
- **CD** ([`.github/workflows/cd.yml`](../.github/workflows/cd.yml)): tự động chạy sau khi CI trên `main` pass, thực hiện remote D1 migration, deploy 2 Workers và chạy `project/scripts/smoke-live.sh`.
- GitHub Secrets trong **Settings → Secrets and variables → Actions** (wrangler tự lấy account từ token):
  - `CLOUDFLARE_API_TOKEN` (quyền `Workers Scripts: Edit`, `D1: Edit`, `Workers KV Storage: Read`, `Account Settings: Read`)
  - `AI_API_KEY` *(tùy chọn)*: Gemini API key; CD đẩy vào Worker bằng `wrangler secret put`. Thiếu thì AI review trả `503`.
