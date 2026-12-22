# 06 — Kiến trúc backend (2 Workers · Chuẩn MVC)

## 06.1 Kiến trúc tổng thể & Stack (MUST)
- Hệ thống chỉ deploy **đúng 2 Cloudflare Workers**: `lexide-backend` (`project/backend/`) và `lexide-frontend` (`project/frontend/`).
- **KHÔNG** chia microservice (`services/*`), **KHÔNG** dùng Service Bindings, **KHÔNG** dùng Cloudflare Queues, **KHÔNG** dùng Docker.
- Stack backend: **Bun** · **Hono** · **TypeScript (strict)** · **Zod** (`@hono/zod-validator`) · **Cloudflare D1** (`DB`) · **Cloudflare KV** (`KV`) · `RATE_LIMITER` · `jose` (RS256 JWT + JWKS).

## 06.2 Kiến trúc MVC bắt buộc (MUST)
Toàn bộ code backend trong `project/backend/src/` **BẮT BUỘC** tuân thủ cấu trúc MVC sau:

```
project/backend/src/
├── index.ts              # Worker entrypoint: re-export createApp + types, export default { fetch }
├── app.ts                # createApp(): đăng ký CORS, requestId, requestLogger, rateLimit, routes, notFound, onError
├── types.ts              # Env, VerifiedJwtClaims, AppVars, AppEnv, domain types
├── routes/               # Router: chỉ khai báo URL + method + middleware + validator → gọi controllers/
├── controllers/          # Controller: điều phối request (Context → models/ + lib/ → views/)
├── models/               # Model: tầng DUY NHẤT được truy vấn D1 / KV
├── views/                # View: serialize DTO & RFC 9457 application/problem+json
├── validators/           # Zod schemas cho request params/query/body
├── middlewares/          # rateLimit, requireAuth, requireWorkspaceAccess, requestLogger, error-handler
└── lib/                  # Tiện ích thuần (crypto, docx, outline, hash, logger)
```

### Quy tắc phân tầng nghiêm ngặt (được kiểm tra tự động bởi `tests/mvc-layers.test.ts`)
1. **Luồng phụ thuộc**: `routes → middlewares / validators → controllers → models / lib → views`.
2. **Chỉ `src/models/*.ts` được gọi `.prepare(` / `.batch(` (SQL)**:
   - **Cấm tuyệt đối** viết SQL trong `routes/`, `controllers/`, `views/`, `middlewares/`, `lib/`.
3. **`src/models/` và `src/lib/` phải độc lập với framework**:
   - **Cấm** import `hono` (kể cả `Context`, `MiddlewareHandler`).
   - **Cấm** import `../views/*`.
4. **`src/views/` chỉ làm nhiệm vụ trình bày (Presentation/Serialization)**:
   - **Cấm** gọi `.prepare(` hoặc bất kỳ truy vấn DB nào.
   - Chỉ được `import type` từ `../models/*` (không runtime import).
   - Chịu trách nhiệm lọc bỏ trường nhạy cảm (`password_hash`, `password_salt`) và trả lỗi chuẩn RFC 9457 `application/problem+json` kèm `X-Correlation-Id`.
5. **`src/routes/` phải mỏng**:
   - Chỉ khai báo đường dẫn, gắn middleware (`requireAuth`, `requireWorkspaceAccess`), gắn `zValidator(..., zodErrorHook)` và gọi `Controller.*`. Không chứa business logic hay SQL.
6. **Khi thêm tính năng / resource mới**:
   - Phải tạo đủ các tầng tương ứng trong `models/`, `views/`, `controllers/`, `routes/`, `validators/` — **không** tạo thư mục `modules/` hay `services/`.

## 06.3 Logging & Observability (MUST)
- Log JSON một dòng qua `src/lib/logger.ts`: `ts, level, service, correlation_id, msg, method, path, status, duration_ms`.
- `X-Correlation-Id` nhận từ client hoặc sinh mới; luôn có trong response header và `ProblemDetails.correlation_id`.

## 06.4 Health (MUST)
- `GET /healthz` (liveness, không chạm DB).
- `GET /ready` (kiểm tra D1 `SELECT 1` và KV JWKS; lỗi ⇒ `503` `application/problem+json`).

## 06.5 Database & Migration (MUST)
- Migration đặt tại `project/backend/migrations/NNNN_*.sql`.
- Không sửa migration đã apply lên remote; thay đổi schema phải tạo file migration mới.

## 06.6 Kiểm tra trước khi merge (MUST)
Chạy trong `project/backend/`:
- `bun run typecheck` (0 errors)
- `bun run contracts:lint` (0 errors, 0 warnings)
- `bun run test` (gồm `tests/mvc-layers.test.ts`, `tests/contract.test.ts`, `tests/integration.test.ts`)
- `./scripts/e2e.sh`
- `npx wrangler deploy --dry-run --config wrangler.jsonc`
