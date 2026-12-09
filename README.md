# LexIDE — Hệ thống Quản lý & Kiểm lỗi Văn bản Luật (INT3503E · Nhóm 12)

Hệ thống soạn thảo, phân tích cấu trúc và quản lý phiên bản văn bản pháp luật Việt Nam theo kiến trúc **2 Cloudflare Workers** (chạy hoàn toàn cục bộ bằng **Wrangler**, không cần Docker):

- **Backend (`project/backend`, `lexide-backend`)**: Hono + Zod + MVC trên Cloudflare Workers + D1 SQLite (`lexide-backend-db`) + KV (RS256 JWKS) + Rate Limiter.
- **Frontend (`project/frontend`, `lexide-frontend`)**: SvelteKit 2 + Svelte 5 + CodeMirror 6 + Workers Static Assets + `/config.json`.

## Tài liệu chính

| Tài liệu | Nội dung |
| :--- | :--- |
| [SRS.md](./project/docs/SRS.md) | Đặc tả nghiệp vụ, phạm vi MVP, thực thể & quy tắc miền |
| [openapi.yaml](./project/backend/contracts/openapi.yaml) | Nguồn chuẩn duy nhất (Single Source of Truth) cho toàn bộ API & schema |
| [DEMO-RUNBOOK.md](./project/docs/DEMO-RUNBOOK.md) | Runbook demo, phương án dự phòng offline/AI lỗi, bảng 23 endpoint & checklist deploy |
| [project/README.md](./project/README.md) | Kiến trúc chi tiết, CI/CD, deploy Cloudflare & Postman/Newman |

---

## 1. Yêu cầu môi trường

- **Bun** `>= 1.2` (khuyến nghị `1.3+`)
- **Node.js** `>= 20` (cung cấp `npx` cho Wrangler CLI)
- **Wrangler** đã được khai báo sẵn trong `devDependencies` (không cần đăng nhập Cloudflare để chạy local)

## 2. Cài đặt dependencies

```bash
(cd project/backend && bun install)
(cd project/frontend && bun install)
```

## 3. Cấu hình biến môi trường cục bộ (`.dev.vars`)

Chạy local hoạt động **ngay lập tức không cần secret** (D1, KV, RS256 JWKS và Rate Limiter đều được Wrangler giả lập cục bộ). Nếu muốn tùy chỉnh, tạo file `.dev.vars` (đã được `.gitignore`):

- `project/backend/.dev.vars` *(tùy chọn — copy từ [`project/backend/.dev.vars.example`](./project/backend/.dev.vars.example), không bao giờ commit key thật)*:
  ```dotenv
  ALLOWED_ORIGIN=*
  FRONTEND_URL=http://localhost:8788
  ACCESS_TOKEN_TTL_SECONDS=3600
  REFRESH_TOKEN_TTL_SECONDS=604800

  # Tùy chọn — bật tính năng rà soát AI (POST /api/v1/documents/:id/ai-review).
  # Nếu bỏ trống, hệ thống vẫn chạy bình thường và riêng ai-review trả về 503 AI_UNAVAILABLE.
  AI_API_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
  AI_API_KEY=replace-with-your-api-key
  AI_MODEL=gemini-2.5-flash
  ```
- `project/frontend/.dev.vars` *(tùy chọn)*:
  ```dotenv
  API_BASE_URL=http://localhost:8080
  ```

> Khi không có `.dev.vars`, các script local tự gán `FRONTEND_URL=http://localhost:8788` và `API_BASE_URL=http://localhost:8080` để không trỏ nhầm vào production.

## 4. Khởi tạo Local D1 (Migrate & Seed)

```bash
cd project/backend
bun run db:migrate   # Áp dụng migrations lên D1 cục bộ (.wrangler/state)
bun run db:seed      # Nạp dữ liệu mẫu idempotent (chạy lại nhiều lần không trùng)
```

**Tài khoản demo sau khi seed** (khớp sẵn form đăng nhập trên giao diện, Workspace: `Vụ Pháp chế — Demo`):
- **Owner:** `demo@lexide.vn` / `Password123!` (gồm 1 trích đoạn `CORPUS` từ `vbpl.vn` + 1 văn bản giả lập `DRAFT` `MOCK-DEMO-001`)
- **Editor:** `editor@lexide.vn` / `Password123!` (đọc/ghi văn bản & chạy AI Review)
- **Viewer:** `viewer@lexide.vn` / `Password123!` (chỉ đọc; mọi thao tác ghi văn bản & AI Review trả về `403 FORBIDDEN`)

## 5. Khởi chạy toàn bộ hệ thống cục bộ bằng Wrangler

### Cách 1: Một lệnh chạy cả Backend + Frontend (khuyên dùng)

```bash
cd project
npm run dev          # Migrate + build FE + chạy 2 Workers bằng Wrangler
# Hoặc kèm seed dữ liệu mẫu:
npm run dev:seed
```

### Cách 2: Chạy riêng từng Worker trên 2 terminal

- **Terminal 1 — Backend Worker** (`http://localhost:8080`):
  ```bash
  cd project/backend && bun run dev
  ```
- **Terminal 2 — Frontend Worker** (`http://localhost:8788`):
  ```bash
  cd project/frontend && bun run dev:worker
  ```

| Service | URL cục bộ | Ghi chú |
| :--- | :--- | :--- |
| Frontend Web IDE | `http://localhost:8788` | SvelteKit SPA + `/config.json` trỏ về `:8080` |
| Backend REST API | `http://localhost:8080` | OpenAPI v1 (`/api/v1/*`), `/healthz`, `/ready`, `/.well-known/jwks.json` |

*(Nếu chỉ muốn hot-reload giao diện SvelteKit, có thể chạy `cd project/frontend && bun run dev` tại `http://localhost:5173`.)*

## 6. Kiểm tra nhanh (`curl`)

```bash
# 1. Backend health & readiness (D1 + JWKS)
curl -s http://localhost:8080/healthz
curl -s http://localhost:8080/ready

# 2. Frontend config & trang chủ SPA
curl -s http://localhost:8788/config.json
curl -sI http://localhost:8788/ | head -n 5

# 3. Đăng nhập bằng tài khoản demo đã seed & lấy danh sách workspace
TOKEN=$(curl -sf -X POST http://localhost:8080/api/v1/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"demo@lexide.vn","password":"Password123!"}' \
  | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).access_token)')

curl -s http://localhost:8080/api/v1/workspaces \
  -H "authorization: Bearer $TOKEN"

# 4. (Tùy chọn) Chạy trọn bộ smoke test trên stack local
./project/scripts/smoke-live.sh http://localhost:8080 http://localhost:8788
```

## 7. Chạy bộ kiểm thử (Tests)

```bash
# Backend: TypeScript, OpenAPI lint, unit/MVC/contract tests, và Wrangler D1 E2E
cd project/backend
bun run typecheck
bun run contracts:lint
bun run test
bun run e2e

# Frontend: SvelteKit/Worker typecheck và Worker unit tests
cd ../frontend
bun run typecheck
bun run test
```

## 8. Khắc phục sự cố & Reset Local DB

- **Reset sạch DB/KV cục bộ (và tùy chọn seed lại):**
  ```bash
  cd project
  npm run clear        # Xóa .wrangler/state và chạy lại migrations (DB trống)
  npm run clear:seed   # Xóa .wrangler/state, chạy migrations và seed dữ liệu mẫu
  ```
- **Xung đột cổng `8080` hoặc `8788`:**
  Kiểm tra tiến trình đang giữ cổng bằng `lsof -i :8080 -i :8788`, hoặc đổi cổng qua `BACKEND_PORT=8081 FRONTEND_PORT=8789 ./project/scripts/dev-local.sh`.
- **Frontend không cập nhật thay đổi mới:**
  Chạy lại `cd project/frontend && bun run build` trước khi khởi động `wrangler dev` (`bun run dev:worker` đã tự build sẵn).

---

<sub>Bài tập tuần 4: [tasks-api](./tasks-api)</sub>
