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
| [`ai-rules/README.md`](./ai-rules/README.md) | Bộ quy chuẩn SOA, MVC, bảo mật và kiểm thử áp dụng cho cả nhóm. |

---

## Phạm vi MVP & Chuẩn kỹ thuật SOA

- **Đã triển khai:**
  - System discovery, `/healthz`, `/ready` (kiểm tra D1 + KV JWKS) và `/.well-known/jwks.json`.
  - Xác thực RS256 JWT + Refresh Token Rotation (phát hiện dùng lại token, thu hồi toàn bộ family) + `Idempotency-Key`.
  - Multi-Workspace cô lập dữ liệu theo `X-Workspace-Id` và quản lý thành viên (`OWNER | EDITOR | VIEWER`).
  - Kho văn bản (`CORPUS | DRAFT`): CRUD, tìm kiếm/lọc, phân trang cursor, nhập `.txt`/`.docx`, tự động tăng phiên bản và tách cây mục lục `Chương → Điều → Khoản → Điểm`.
  - Web IDE (`lexide-frontend`) kết nối trực tiếp API thật, hiển thị `X-Correlation-Id` và lỗi chuẩn RFC 9457.
- **Đang hoàn thiện cho MVP:** Khóa thao tác ghi đối với `VIEWER` (`403`) và bổ sung tính năng **Rà soát dự thảo bằng AI (1 lời gọi LLM đồng bộ, stateless)**.
- **Cơ chế Validation & Chất lượng:**
  - Thiết kế Contract-First bằng OpenAPI 3.1 (`bun run contracts:lint` qua `@redocly/cli`) + AJV contract tests (`tests/contract.test.ts`).
  - Validation đầu vào runtime bằng Zod (`@hono/zod-validator` trong `src/validators/`) + chuẩn lỗi **RFC 9457** `application/problem+json` kèm `X-Correlation-Id`.
  - Kiểm tra ranh giới tầng MVC tự động qua `tests/mvc-layers.test.ts`.

---

## Chạy cục bộ (Wrangler)

### 1. Backend Worker (`http://localhost:8080`)
```bash
cd project/backend
bun install
bun run db:migrate
bun run typecheck
bun run contracts:lint
bun run test
./scripts/e2e.sh
bun run dev
```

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

1. Chạy migration lên D1 (`lexide-backend-db`) và deploy Backend Worker (`lexide-backend`):
   ```bash
   cd project/backend
   ./scripts/migrate-remote.sh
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

- Collection: [`postman/lexide-backend.postman_collection.json`](./postman/lexide-backend.postman_collection.json) (6 folders, 44 requests)
- Production Environment: [`postman/lexide-prod.postman_environment.json`](./postman/lexide-prod.postman_environment.json)
- Local Environment: [`postman/lexide-local.postman_environment.json`](./postman/lexide-local.postman_environment.json)

Chạy tự động trên production bằng Newman:
```bash
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-prod.postman_environment.json \
    --working-dir project/postman \
    --bail
```

---

## CI/CD (GitHub Actions)

- **CI** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)): chạy trên mỗi PR và push vào `main` (`verify-two-workers`, `backend-ci`, `frontend-ci`).
- **CD** ([`.github/workflows/cd.yml`](../.github/workflows/cd.yml)): tự động chạy sau khi CI trên `main` pass, thực hiện remote D1 migration, deploy 2 Workers và chạy `project/scripts/smoke-live.sh`.
- Cấu hình 2 GitHub Secrets trong **Settings → Secrets and variables → Actions**:
  - `CLOUDFLARE_API_TOKEN` (quyền `Workers Scripts: Edit`, `D1: Edit`, `Workers KV Storage: Read`, `Account Settings: Read`)
  - `CLOUDFLARE_ACCOUNT_ID`
