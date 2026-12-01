# Bằng chứng kiểm thử toàn bộ API trên Local (`wrangler dev`)

Toàn bộ **44 requests / 94 assertions** (bao phủ 22 endpoints Backend `http://localhost:8080`, Frontend `/config.json` `http://localhost:8788`, các case bảo mật 400/401/403/404/409 và cleanup) đã chạy thật trên **Cloudflare Workers local (`wrangler dev`) + D1 local** với **0 lỗi**.

## Tóm tắt kết quả Newman Local
- **Requests**: `44 executed / 0 failed`
- **Assertions**: `94 executed / 0 failed`
- **Total duration**: `709ms` (`avg: 5ms`, `min: 3ms`, `max: 14ms`)
- **Log đầy đủ**: [`local-newman-raw.log`](./local-newman-raw.log)

## Ảnh chụp màn hình Terminal

### 1. System & Auth (`01. System & Health` + `02. Auth & Token Lifecycle`)
![Local Routes — System & Auth](./01-local-routes-system-auth.png)

### 2. Workspaces & Documents (`03. Workspaces` + `04. Documents`)
![Local Routes — Workspaces & Documents](./02-local-routes-workspaces-documents.png)

### 3. Security Probes, Cleanup & Newman Summary
![Local Routes — Security, Cleanup & Summary](./03-local-routes-security-cleanup-summary.png)

### 4. Phản hồi JSON thật từ Local D1 (`curl`)
![Local curl JSON Responses](./04-local-curl-json-responses.png)

## Lệnh chạy lại trên Local
```bash
# Terminal 1: Backend Worker (localhost:8080)
cd project/backend && bun run dev

# Terminal 2: Frontend Worker (localhost:8788)
cd project/frontend && bun run dev:worker

# Terminal 3: Chạy toàn bộ 44 requests qua Newman
npx --yes newman run project/postman/lexide-backend.postman_collection.json \
    -e project/postman/lexide-local.postman_environment.json \
    --working-dir project/postman \
    --bail
```
