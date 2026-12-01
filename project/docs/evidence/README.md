# Bằng chứng kiểm thử toàn bộ API trên Local (`Terminal.app` + `wrangler dev`)

Toàn bộ **44 requests / 94 assertions** (bao phủ 22 endpoints Backend `http://localhost:8080`, Frontend `/config.json` `http://localhost:8788`, các case bảo mật 400/401/403/404/409 và cleanup) đã chạy thật trên **Cloudflare Workers local (`wrangler dev`) + D1 local** và chụp trực tiếp từ cửa sổ **macOS `Terminal.app` thật**.

## Kết quả Newman Local
- **Requests**: `44 executed / 0 failed`
- **Assertions**: `94 executed / 0 failed`
- **Total duration**: `714ms` (`avg: 5ms`, `min: 3ms`, `max: 16ms`)

## Ảnh chụp màn hình `Terminal.app` thật

### 1. System & Auth (`01. System & Health` + `02. Auth`)
![Terminal.app — System & Auth](./01-terminal-system-auth-part1.png)

### 2. Auth Rotation & Workspaces (`02. Auth` + `03. Workspaces`)
![Terminal.app — Auth & Workspaces](./02-terminal-auth-workspaces.png)

### 3. Documents (`04. Documents (Library)`)
![Terminal.app — Documents](./03-terminal-documents.png)

### 4. Security Probes, Cleanup & Newman Summary
![Terminal.app — Security, Cleanup & Summary](./04-terminal-security-cleanup-summary.png)

### 5. Phản hồi JSON thật từ Local D1 (`curl`)
![Terminal.app — Real curl JSON](./05-terminal-curl-local-json.png)

## Lệnh chạy lại trên Local
```bash
./project/scripts/run-local-evidence.sh
```
