# LexIDE — Hệ thống Quản lý & Kiểm lỗi Văn bản Luật trên Cloudflare Workers

Hệ thống chạy hoàn toàn trên **Cloudflare Workers / Wrangler** với **2 Workers duy nhất** (không chia microservice, không Docker):
- **Backend Worker (`lexide-backend`)** trong `project/backend/`: Modular Monolith theo chuẩn **MVC** (`models/`, `views/`, `controllers/`, `routes/`, `validators/`, `middlewares/`, `lib/`), dùng 1 Cloudflare D1 (`lexide-backend-db`), 1 KV (`KV`) và Rate Limiter (`RATE_LIMITER`).
- **Frontend Worker (`lexide-frontend`)** trong `project/frontend/`: SvelteKit 2 + Svelte 5 + CodeMirror 6 + Workers Static Assets + `/config.json`.

## Chạy cục bộ (Wrangler)

Backend Worker (`http://localhost:8080`):
```bash
cd project/backend
bun install
bun run typecheck
bun run contracts:lint
bun run test
./scripts/e2e.sh
bun run dev
```

Frontend Worker (`http://localhost:8788`):
```bash
cd project/frontend
bun install
bun run typecheck
bun run test
bun run build
bun run dev:worker
```

## Deploy lên Cloudflare (2 Workers)

1. Chạy migration lên D1 (`lexide-soa-identity-db`) và deploy Backend Worker (`lexide-backend`):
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
3. Chạy smoke test trên live:
   ```bash
   ./project/scripts/smoke-live.sh
   ```

## Postman Collection & Newman (Test Production)

- Collection: [`project/postman/lexide-backend.postman_collection.json`](./postman/lexide-backend.postman_collection.json) (6 folders, 44 requests)
- Production Environment: [`project/postman/lexide-prod.postman_environment.json`](./postman/lexide-prod.postman_environment.json)
- Local Environment: [`project/postman/lexide-local.postman_environment.json`](./postman/lexide-local.postman_environment.json)

Chạy tự động trên production bằng Newman:
```bash
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-prod.postman_environment.json \
    --working-dir project/postman \
    --bail
```

## CI/CD (GitHub Actions)

- **CI** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)): chạy trên mỗi PR và push vào `main` (`verify-two-workers`, `backend-ci`, `frontend-ci`).
- **CD** ([`.github/workflows/cd.yml`](../.github/workflows/cd.yml)): tự động chạy sau khi CI trên `main` pass, thực hiện remote D1 migration, deploy 2 Workers và chạy `project/scripts/smoke-live.sh`.
- Cần cấu hình 2 GitHub Secrets trong **Settings → Secrets and variables → Actions**:
  - `CLOUDFLARE_API_TOKEN` (quyền `Workers Scripts: Edit`, `D1: Edit`, `Workers KV Storage: Read`, `Account Settings: Read`)
  - `CLOUDFLARE_ACCOUNT_ID` (`98e26f44379fc23ac02bd0c2bf84a985`)
